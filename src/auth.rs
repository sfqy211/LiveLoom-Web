//! 浏览器账号和 12 小时服务端会话。运维密钥只用于首次设置及独立的节点 API。

use crate::{ApiError, Archive};
use argon2::{
    password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};
use axum::Extension;
use axum::{
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio_postgres::{Row, Transaction};
use uuid::Uuid;

/// 会话 cookie 名。`__Host-` 前缀要求 Secure + Path=/ + 无 Domain，
/// 能挡掉子域覆盖 cookie；本机 http 调试时降级成普通名字（见 [`cookie_name`]）。
const COOKIE_NAME_SECURE: &str = "__Host-liveloom_admin";
const COOKIE_NAME_PLAIN: &str = "liveloom_admin";

/// 会话有效期。管理动作是低频操作，半天足够，过期就重新登录。
const SESSION_TTL: Duration = Duration::from_secs(12 * 60 * 60);

/// 登录失败后锁定的时间窗口与阈值，防止在线猜密码。
const LOGIN_WINDOW: Duration = Duration::from_secs(5 * 60);
const LOGIN_MAX_FAILURES: usize = 10;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Credentials {
    pub username: String,
    pub password: String,
}

#[derive(Deserialize)]
pub(crate) struct Setup {
    username: String,
    password: String,
    setup_key: String,
}

#[derive(Clone, Serialize)]
pub(crate) struct Account {
    pub id: Uuid,
    pub username: String,
    pub role: String,
}

impl Account {
    pub(crate) fn from_row(row: &Row) -> Self {
        Self {
            id: row.get("id"),
            username: row.get("username"),
            role: row.get("role"),
        }
    }

    pub(crate) fn require_super(&self) -> Result<(), ApiError> {
        if self.role != "super_admin" {
            return Err(ApiError::forbidden());
        }
        Ok(())
    }
}

pub(crate) async fn audit(
    tx: &Transaction<'_>,
    actor: Uuid,
    action: &str,
    target: impl ToString,
) -> Result<(), ApiError> {
    tx.execute(
        "INSERT INTO ll_audit (actor_id, action, target) VALUES ($1,$2,$3)",
        &[&actor, &action, &target.to_string()],
    )
    .await?;
    Ok(())
}

// 限制密码计算的并发和内存占用，避免阻塞异步运行时。
static PASSWORD_JOBS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

async fn password_job<T: Send + 'static>(
    job: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ApiError> {
    let permit = PASSWORD_JOBS.try_acquire().map_err(|_| too_many())?;
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        job()
    })
    .await
    .map_err(|_| ApiError::unavailable())
}

pub(crate) async fn hash_password(password: String) -> Result<String, ApiError> {
    if password.trim().chars().count() < 12 || password.len() > 512 {
        return Err(ApiError::invalid(
            "password must contain at least 12 characters and at most 512 bytes",
        ));
    }
    password_job(move || {
        let salt = SaltString::encode_b64(Uuid::new_v4().as_bytes())
            .map_err(|_| ApiError::unavailable())?;
        Argon2::default()
            .hash_password(password.as_bytes(), &salt)
            .map(|hash| hash.to_string())
            .map_err(|_| ApiError::unavailable())
    })
    .await?
}

pub(crate) fn valid_name(raw: &str) -> Result<&str, ApiError> {
    let name = raw.trim();
    if !(2..=40).contains(&name.chars().count())
        || !name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(ApiError::invalid("invalid username"));
    }
    Ok(name)
}

fn too_many() -> ApiError {
    ApiError(
        StatusCode::TOO_MANY_REQUESTS,
        "too many attempts; try again later".into(),
    )
}

#[derive(Default)]
pub(crate) struct LoginLimits {
    failures: std::sync::Mutex<Vec<(String, Instant)>>,
}

impl LoginLimits {
    fn check(&self, username: &str, failure: bool) -> Result<(), ApiError> {
        let mut entries = self.failures.lock().expect("failure lock poisoned");
        entries.retain(|(_, at)| at.elapsed() < LOGIN_WINDOW);
        let name = username.to_lowercase();
        if entries.len() >= 1000
            || entries.iter().filter(|(user, _)| *user == name).count() >= LOGIN_MAX_FAILURES
        {
            return Err(too_many());
        }
        if failure {
            entries.push((name, Instant::now()));
        }
        Ok(())
    }
}

pub(crate) async fn authenticate(
    state: &Archive,
    credentials: Credentials,
) -> Result<(Account, String), ApiError> {
    let name = valid_name(&credentials.username)?;
    state.limits.check(name, false)?;
    let row = state.connect().await?.query_opt(
        "SELECT id,username,role,password_hash FROM ll_accounts WHERE lower(username)=lower($1)", &[&name]
    ).await?;
    if let Some(row) = row {
        let hash: String = row.get("password_hash");
        let encoded = hash.clone();
        let password = credentials.password;
        if password.len() <= 512
            && password_job(move || {
                PasswordHash::new(&encoded).is_ok_and(|phc| {
                    Argon2::default()
                        .verify_password(password.as_bytes(), &phc)
                        .is_ok()
                })
            })
            .await?
        {
            return Ok((Account::from_row(&row), hash));
        }
    }
    state.limits.check(name, true)?;
    Err(ApiError::unauthorized())
}

/// 判断当前连接是不是 https：决定 cookie 能不能带 Secure。
///
/// nginx 同源反代时会把 `X-Forwarded-Proto` 传过来；本机开发是纯 http，
/// 这时不能加 Secure，否则浏览器直接丢弃 cookie。
fn is_https(headers: &HeaderMap) -> bool {
    headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .map(|value| value.eq_ignore_ascii_case("https"))
        .unwrap_or(false)
}

fn cookie_name(headers: &HeaderMap) -> &'static str {
    if is_https(headers) {
        COOKIE_NAME_SECURE
    } else {
        COOKIE_NAME_PLAIN
    }
}

fn session_cookie(headers: &HeaderMap, token: &str) -> String {
    let secure = if is_https(headers) { "; Secure" } else { "" };
    // Max-Age 与会话有效期对齐；HttpOnly 让脚本读不到，Strict 让跨站请求带不上。
    format!(
        "{}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={}{secure}",
        cookie_name(headers),
        SESSION_TTL.as_secs()
    )
}

fn clear_cookie(headers: &HeaderMap) -> String {
    let secure = if is_https(headers) { "; Secure" } else { "" };
    format!(
        "{}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0{secure}",
        cookie_name(headers)
    )
}

/// 从 cookie 头里取会话令牌。只认我们自己的那个名字。
fn session_token(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    let name = cookie_name(headers);
    raw.split(';')
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.to_string())
        .filter(|value| !value.is_empty())
}

fn digest_of(token: &str) -> [u8; 32] {
    Sha256::digest(token.as_bytes()).into()
}

async fn issue_session(
    tx: &Transaction<'_>,
    account: &Account,
    headers: &HeaderMap,
) -> Result<Response, ApiError> {
    let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    tx.execute("DELETE FROM ll_web_sessions WHERE expires_at <= now()", &[])
        .await?;
    tx.execute(
        "INSERT INTO ll_web_sessions (digest,account_id,expires_at)
        VALUES ($1,$2,now()+make_interval(secs=>$3))",
        &[
            &&digest_of(&token)[..],
            &account.id,
            &SESSION_TTL.as_secs_f64(),
        ],
    )
    .await?;
    audit(tx, account.id, "login", account.id).await?;
    Ok((
        [(header::SET_COOKIE, session_cookie(headers, &token))],
        Json(json!({"authenticated":true,"account":account})),
    )
        .into_response())
}

pub(crate) async fn setup(
    State(state): State<Arc<Archive>>,
    headers: HeaderMap,
    Json(input): Json<Setup>,
) -> Result<Response, ApiError> {
    use subtle::ConstantTimeEq;
    state.limits.check(":setup", false)?;
    if !bool::from(digest_of(&input.setup_key).ct_eq(&state.admin_token)) {
        state.limits.check(":setup", true)?;
        return Err(ApiError::unauthorized());
    }
    let username = valid_name(&input.username)?;
    if input.password == input.setup_key {
        return Err(ApiError::invalid("choose a separate password"));
    }
    let hash = hash_password(input.password).await?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    tx.batch_execute("LOCK TABLE ll_accounts IN SHARE ROW EXCLUSIVE MODE")
        .await?;
    if tx
        .query_opt("SELECT 1 FROM ll_accounts LIMIT 1", &[])
        .await?
        .is_some()
    {
        return Err(ApiError::conflict("already initialized"));
    }
    let account = crate::accounts::insert(&tx, username, &hash, "super_admin").await?;
    audit(&tx, account.id, "setup", account.id).await?;
    let response = issue_session(&tx, &account, &headers).await?;
    tx.commit().await?;
    Ok(response)
}

pub(crate) async fn login(
    State(state): State<Arc<Archive>>,
    headers: HeaderMap,
    Json(credentials): Json<Credentials>,
) -> Result<Response, ApiError> {
    let (account, hash) = authenticate(&state, credentials).await?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let row = tx
        .query_opt(
            "SELECT id,username,role FROM ll_accounts WHERE id=$1 AND password_hash=$2 FOR SHARE",
            &[&account.id, &hash],
        )
        .await?
        .ok_or_else(ApiError::unauthorized)?;
    let response = issue_session(&tx, &Account::from_row(&row), &headers).await?;
    tx.commit().await?;
    Ok(response)
}

pub(crate) async fn logout(
    State(state): State<Arc<Archive>>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    if let Some(token) = session_token(&headers) {
        state
            .connect()
            .await?
            .execute(
                "DELETE FROM ll_web_sessions WHERE digest=$1",
                &[&&digest_of(&token)[..]],
            )
            .await?;
    }
    Ok((
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, clear_cookie(&headers))],
    )
        .into_response())
}

pub(crate) async fn current(
    state: &Archive,
    headers: &HeaderMap,
) -> Result<Option<Account>, ApiError> {
    let Some(token) = session_token(headers) else {
        return Ok(None);
    };
    let row = state.connect().await?.query_opt(
        "SELECT a.id,username,role FROM ll_web_sessions s JOIN ll_accounts a ON a.id=s.account_id
         WHERE digest=$1 AND expires_at>now()", &[&&digest_of(&token)[..]]).await?;
    Ok(row.as_ref().map(Account::from_row))
}

pub(crate) async fn me(
    State(state): State<Arc<Archive>>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let account = current(&state, &headers).await?;
    let setup_required = account.is_none()
        && state
            .connect()
            .await?
            .query_opt("SELECT 1 FROM ll_accounts LIMIT 1", &[])
            .await?
            .is_none();
    Ok(Json(
        json!({"authenticated":account.is_some(),"account":account,"setup_required":setup_required}),
    ))
}

pub(crate) async fn require_admin(
    Extension(account): Extension<Account>,
    request: Request,
    next: Next,
) -> Response {
    if account.role != "admin" && account.role != "super_admin" {
        return ApiError::forbidden().into_response();
    }
    next.run(request).await
}

pub(crate) async fn require_session(
    State(state): State<Arc<Archive>>,
    mut request: Request,
    next: Next,
) -> Response {
    match current(&state, request.headers()).await {
        Ok(Some(account)) => {
            request.extensions_mut().insert(account);
        }
        Ok(None) => return ApiError::unauthorized().into_response(),
        Err(error) => return error.into_response(),
    }
    // 带 body 的写操作只接受 JSON：跨站表单提交的 content-type 不会是
    // application/json，配合 SameSite=Strict 构成第二道防线。
    // 没有 body 的写操作（撤回、恢复这类）不要求 content-type —— 可能性更低，
    // 而且跨站表单提交也伪造不出「已登录的会话」。
    let has_body = request
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
        .is_some_and(|length| length > 0);
    let is_json = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.starts_with("application/json"));
    if has_body && !is_json {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Json(json!({"error": "content-type must be application/json"})),
        )
            .into_response();
    }
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_limits_are_per_account() {
        let limits = LoginLimits::default();
        for _ in 0..LOGIN_MAX_FAILURES {
            assert!(limits.check("user", true).is_ok());
        }
        assert!(limits.check("User", false).is_err());
        assert!(limits.check("someone", false).is_ok());
    }

    #[test]
    fn cookie_is_secure_only_behind_https() {
        let mut https = HeaderMap::new();
        https.insert("x-forwarded-proto", "https".parse().unwrap());
        let cookie = session_cookie(&https, "token");
        assert!(cookie.contains("__Host-liveloom_admin=token"));
        assert!(cookie.contains("Secure"));
        assert!(cookie.contains("HttpOnly"));
        assert!(cookie.contains("SameSite=Strict"));

        let plain = HeaderMap::new();
        let cookie = session_cookie(&plain, "token");
        // 本机 http 下不能加 Secure，否则浏览器丢弃 cookie
        assert!(cookie.contains("liveloom_admin=token"));
        assert!(!cookie.contains("Secure"));
    }

    #[test]
    fn reads_only_its_own_cookie() {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::COOKIE,
            "other=1; liveloom_admin=abc".parse().unwrap(),
        );
        assert_eq!(session_token(&headers).as_deref(), Some("abc"));

        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, "other=1".parse().unwrap());
        assert_eq!(session_token(&headers), None);
    }
}
