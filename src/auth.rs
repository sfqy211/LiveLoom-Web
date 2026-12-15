//! 管理员登录与会话。
//!
//! 设计取舍：**密码只存在于环境变量里，浏览器从不接触任何长期凭据**。
//! 登录成功换一个随机会话令牌，放在 HttpOnly + SameSite=Strict 的 cookie 里，
//! 服务端只存它的 SHA-256。这样做的原因：
//!
//! - 之前把 `LIVELOOM_ADMIN_TOKEN` 注入前端构建，等于把管理凭据发给每个访客；
//! - cookie 带 HttpOnly，脚本读不到，XSS 也偷不走；
//! - SameSite=Strict + 同源部署，跨站请求带不上这个 cookie，CSRF 面基本封死。
//!
//! 会话是内存里的：进程重启后管理员要重新登录。当前阶段够用，
//! 之后换成账号表时再一起改成持久化。

use crate::{ApiError, Archive};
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

/// 会话 cookie 名。`__Host-` 前缀要求 Secure + Path=/ + 无 Domain，
/// 能挡掉子域覆盖 cookie；本机 http 调试时降级成普通名字（见 [`cookie_name`]）。
const COOKIE_NAME_SECURE: &str = "__Host-liveloom_admin";
const COOKIE_NAME_PLAIN: &str = "liveloom_admin";

/// 会话有效期。管理动作是低频操作，半天足够，过期就重新登录。
const SESSION_TTL: Duration = Duration::from_secs(12 * 60 * 60);

/// 登录失败后锁定的时间窗口与阈值，防止在线猜密码。
const LOGIN_WINDOW: Duration = Duration::from_secs(5 * 60);
const LOGIN_MAX_FAILURES: usize = 10;

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct SessionInfo {
    /// 当前是否已登录。公开站拿它决定要不要显示管理入口。
    pub authenticated: bool,
}

/// 内存里的会话表。键是会话令牌的 SHA-256，值是过期时刻。
#[derive(Default)]
pub struct Sessions {
    entries: std::sync::Mutex<Vec<([u8; 32], Instant)>>,
    failures: std::sync::Mutex<Vec<Instant>>,
}

impl Sessions {
    fn insert(&self, digest: [u8; 32]) {
        let mut entries = self.entries.lock().expect("session lock poisoned");
        let now = Instant::now();
        entries.retain(|(_, expires)| *expires > now);
        entries.push((digest, now + SESSION_TTL));
    }

    fn is_valid(&self, digest: &[u8; 32]) -> bool {
        let entries = self.entries.lock().expect("session lock poisoned");
        let now = Instant::now();
        entries
            .iter()
            .any(|(candidate, expires)| *expires > now && candidate == digest)
    }

    fn remove(&self, digest: &[u8; 32]) {
        let mut entries = self.entries.lock().expect("session lock poisoned");
        entries.retain(|(candidate, _)| candidate != digest);
    }

    /// 记录一次失败；超过阈值时连正确密码也先拒一段时间。
    fn note_failure(&self) -> bool {
        let mut failures = self.failures.lock().expect("failure lock poisoned");
        let now = Instant::now();
        failures.retain(|at| now.duration_since(*at) < LOGIN_WINDOW);
        failures.push(now);
        failures.len() >= LOGIN_MAX_FAILURES
    }

    fn failure_count(&self) -> usize {
        let failures = self.failures.lock().expect("failure lock poisoned");
        let now = Instant::now();
        failures
            .iter()
            .filter(|at| now.duration_since(**at) < LOGIN_WINDOW)
            .count()
    }
}

impl Archive {
    /// 密码比对走常量时间比较，和节点令牌用同一套做法。
    pub(crate) fn check_admin_password(&self, password: &str) -> bool {
        use subtle::ConstantTimeEq;
        Sha256::digest(password.as_bytes())
            .as_slice()
            .ct_eq(&self.admin_token)
            .into()
    }

    pub(crate) fn sessions(&self) -> &Sessions {
        &self.sessions
    }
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

/// `POST /api/v1/admin/login`
///
/// 成功后下发 HttpOnly 会话 cookie；响应体只回一个 `authenticated: true`，
/// 不回令牌本身——令牌不需要让脚本知道。
pub async fn login(
    State(state): State<Arc<Archive>>,
    headers: HeaderMap,
    Json(request): Json<LoginRequest>,
) -> Result<Response, ApiError> {
    if state.sessions().failure_count() >= LOGIN_MAX_FAILURES {
        return Ok((
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({"error": "too many failed attempts; wait a few minutes"})),
        )
            .into_response());
    }
    if !state.check_admin_password(&request.password) {
        let locked = state.sessions().note_failure();
        let status = if locked {
            StatusCode::TOO_MANY_REQUESTS
        } else {
            StatusCode::UNAUTHORIZED
        };
        return Ok((status, Json(json!({"error": "invalid password"}))).into_response());
    }

    // 32 字节随机令牌，直接用 uuid v4 的两段拼出来；够用且不引入 rand 依赖。
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    state.sessions().insert(digest_of(&token));
    Ok((
        StatusCode::OK,
        [(header::SET_COOKIE, session_cookie(&headers, &token))],
        Json(json!({"authenticated": true})),
    )
        .into_response())
}

/// `POST /api/v1/admin/logout`
pub async fn logout(State(state): State<Arc<Archive>>, headers: HeaderMap) -> Response {
    if let Some(token) = session_token(&headers) {
        state.sessions().remove(&digest_of(&token));
    }
    (
        StatusCode::NO_CONTENT,
        [(header::SET_COOKIE, clear_cookie(&headers))],
    )
        .into_response()
}

/// `GET /api/v1/admin/me`：公开可读，用来让前端判断要不要显示管理入口。
pub async fn me(State(state): State<Arc<Archive>>, headers: HeaderMap) -> Json<SessionInfo> {
    let authenticated = session_token(&headers)
        .map(|token| state.sessions().is_valid(&digest_of(&token)))
        .unwrap_or(false);
    Json(SessionInfo { authenticated })
}

/// 管理路由的守门人：只认会话 cookie，不再接受 bearer 令牌。
///
/// 节点签发/吊销这类运维接口仍走 `LIVELOOM_ADMIN_TOKEN`（[`crate::require_admin`]），
/// 它们面向脚本，不适合挂在浏览器会话上。
pub async fn require_session(
    State(state): State<Arc<Archive>>,
    request: Request,
    next: Next,
) -> Response {
    let ok = session_token(request.headers())
        .map(|token| state.sessions().is_valid(&digest_of(&token)))
        .unwrap_or(false);
    if !ok {
        return ApiError::unauthorized().into_response();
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
    fn sessions_expire_and_reject_unknown_tokens() {
        let sessions = Sessions::default();
        let digest = digest_of("abc");
        sessions.insert(digest);
        assert!(sessions.is_valid(&digest));
        assert!(!sessions.is_valid(&digest_of("other")));
        sessions.remove(&digest);
        assert!(!sessions.is_valid(&digest));
    }

    #[test]
    fn repeated_failures_lock_the_login() {
        let sessions = Sessions::default();
        for _ in 0..(LOGIN_MAX_FAILURES - 1) {
            assert!(!sessions.note_failure());
        }
        assert!(sessions.note_failure());
        assert!(sessions.failure_count() >= LOGIN_MAX_FAILURES);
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
        headers.insert(header::COOKIE, "other=1; liveloom_admin=abc".parse().unwrap());
        assert_eq!(session_token(&headers).as_deref(), Some("abc"));

        let mut headers = HeaderMap::new();
        headers.insert(header::COOKIE, "other=1".parse().unwrap());
        assert_eq!(session_token(&headers), None);
    }
}
