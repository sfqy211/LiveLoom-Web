use crate::{
    auth::{self, audit, hash_password, valid_name, Account, Credentials},
    nodes, ApiError, Archive,
};
use axum::{
    extract::{Path, State},
    http::StatusCode,
    Extension, Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use tokio_postgres::Transaction;
use uuid::Uuid;

fn check_role(role: &str) -> Result<(), ApiError> {
    if !matches!(role, "super_admin" | "admin" | "contributor") {
        return Err(ApiError::invalid("invalid role"));
    }
    Ok(())
}

pub(crate) async fn insert(
    tx: &Transaction<'_>,
    username: &str,
    hash: &str,
    role: &str,
) -> Result<Account, ApiError> {
    let row = tx
        .query_opt(
            "INSERT INTO ll_accounts (id,username,password_hash,role) VALUES ($1,$2,$3,$4)
         ON CONFLICT DO NOTHING RETURNING id,username,role",
            &[&Uuid::new_v4(), &username, &hash, &role],
        )
        .await?
        .ok_or_else(|| ApiError::conflict("username taken"))?;
    Ok(Account::from_row(&row))
}

#[derive(Deserialize)]
pub(crate) struct NewAccount {
    username: String,
    password: String,
    role: String,
}

pub(crate) async fn create(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Json(input): Json<NewAccount>,
) -> Result<Json<Account>, ApiError> {
    actor.require_super()?;
    check_role(&input.role)?;
    let name = valid_name(&input.username)?;
    let hash = hash_password(input.password).await?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let account = insert(&tx, name, &hash, &input.role).await?;
    audit(
        &tx,
        actor.id,
        "create_account",
        format!("{} · {}", name, input.role),
    )
    .await?;
    tx.commit().await?;
    Ok(Json(account))
}

pub(crate) async fn list(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
) -> Result<Json<Value>, ApiError> {
    actor.require_super()?;
    let rows = state
        .connect()
        .await?
        .query(
            "SELECT id,username,role FROM ll_accounts ORDER BY created_at,id",
            &[],
        )
        .await?;
    Ok(Json(
        json!({"accounts":rows.iter().map(Account::from_row).collect::<Vec<_>>()}),
    ))
}

#[derive(Deserialize)]
pub(crate) struct RoleChange {
    role: String,
}

pub(crate) async fn change_role(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<Uuid>,
    Json(input): Json<RoleChange>,
) -> Result<StatusCode, ApiError> {
    actor.require_super()?;
    check_role(&input.role)?;
    if actor.id == id {
        return Err(ApiError::conflict("cannot change own role"));
    }
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    // 串行检查发起者仍为超管，防止两位超管同时将对方降级。
    tx.batch_execute("LOCK TABLE ll_accounts IN SHARE ROW EXCLUSIVE MODE")
        .await?;
    if tx
        .query_opt(
            "SELECT 1 FROM ll_accounts WHERE id=$1 AND role='super_admin'",
            &[&actor.id],
        )
        .await?
        .is_none()
    {
        return Err(ApiError::forbidden());
    }
    let row = tx
        .query_opt(
            "UPDATE ll_accounts SET role=$2 WHERE id=$1 RETURNING username",
            &[&id, &input.role],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("unknown account"))?;
    tx.execute("DELETE FROM ll_web_sessions WHERE account_id=$1", &[&id])
        .await?;
    audit(
        &tx,
        actor.id,
        "change_role",
        format!("{} · {}", row.get::<_, String>(0), input.role),
    )
    .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
pub(crate) struct PasswordChange {
    current_password: String,
    password: String,
}

pub(crate) async fn change_password(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Json(input): Json<PasswordChange>,
) -> Result<StatusCode, ApiError> {
    let (_, old) = auth::authenticate(
        &state,
        Credentials {
            username: actor.username,
            password: input.current_password,
        },
    )
    .await?;
    let hash = hash_password(input.password).await?;
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    if tx
        .execute(
            "UPDATE ll_accounts SET password_hash=$2 WHERE id=$1 AND password_hash=$3",
            &[&actor.id, &hash, &old],
        )
        .await?
        != 1
    {
        return Err(ApiError::unauthorized());
    }
    tx.execute(
        "DELETE FROM ll_web_sessions WHERE account_id=$1",
        &[&actor.id],
    )
    .await?;
    audit(&tx, actor.id, "change_password", actor.id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn invite(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
) -> Result<Json<Value>, ApiError> {
    actor.require_super()?;
    let code = Uuid::new_v4().simple().to_string();
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    tx.execute("DELETE FROM ll_invitations WHERE expires_at<=now()", &[])
        .await?;
    tx.execute(
        "INSERT INTO ll_invitations VALUES ($1,$2,now()+interval '24 hours')",
        &[&Sha256::digest(code.as_bytes()).as_slice(), &actor.id],
    )
    .await?;
    audit(&tx, actor.id, "invite", "contributor").await?;
    tx.commit().await?;
    Ok(Json(json!({"code":code})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct DeviceLogin {
    username: String,
    password: String,
    device_name: String,
    invitation: Option<String>,
}

// 首次在录制端设置账号时提交邀请码，其他机器登录同一账号只需提供设备名与账号密码。
pub(crate) async fn device_login(
    State(state): State<Arc<Archive>>,
    Json(input): Json<DeviceLogin>,
) -> Result<Json<nodes::IssuedNode>, ApiError> {
    let name = valid_name(&input.username)?;
    let mut db;
    let tx;
    let account = if let Some(code) = input.invitation {
        let digest = Sha256::digest(code.trim().as_bytes());
        let valid = "SELECT 1 FROM ll_invitations WHERE digest=$1 AND expires_at>now()";
        if state
            .connect()
            .await?
            .query_opt(valid, &[&digest.as_slice()])
            .await?
            .is_none()
        {
            return Err(ApiError::forbidden());
        }
        let hash = hash_password(input.password).await?;
        db = state.connect().await?;
        tx = db.transaction().await?;
        if tx
            .execute(
                "DELETE FROM ll_invitations WHERE digest=$1 AND expires_at>now()",
                &[&digest.as_slice()],
            )
            .await?
            != 1
        {
            return Err(ApiError::forbidden());
        }
        let account = insert(&tx, name, &hash, "contributor").await?;
        audit(&tx, account.id, "register_device_account", account.id).await?;
        account
    } else {
        let (account, hash) = auth::authenticate(
            &state,
            Credentials {
                username: input.username,
                password: input.password,
            },
        )
        .await?;
        db = state.connect().await?;
        tx = db.transaction().await?;
        tx.query_opt(
            "SELECT id FROM ll_accounts WHERE id=$1 AND password_hash=$2 FOR SHARE",
            &[&account.id, &hash],
        )
        .await?
        .ok_or_else(ApiError::unauthorized)?;
        account
    };
    issue_for_account(tx, account.id, &input.device_name).await
}

#[derive(Deserialize)]
pub(crate) struct DeviceName {
    name: String,
}

pub(crate) async fn pair_device(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Json(input): Json<DeviceName>,
) -> Result<Json<nodes::IssuedNode>, ApiError> {
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    issue_for_account(tx, actor.id, &input.name).await
}

async fn issue_for_account(
    tx: Transaction<'_>,
    owner: Uuid,
    name: &str,
) -> Result<Json<nodes::IssuedNode>, ApiError> {
    let device = nodes::issue_device(&tx, name, Some(owner)).await?;
    audit(&tx, owner, "add_device", device.node.id).await?;
    tx.commit().await?;
    Ok(Json(device))
}

pub(crate) async fn devices(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
) -> Result<Json<Value>, ApiError> {
    let rows = state
        .connect()
        .await?
        .query(
            "SELECT n.id,n.name,a.username,n.created_at_ms,n.revoked_at_ms,
             (SELECT count(*) FROM ll_batches b WHERE b.node_id=n.id),
             (SELECT count(*) FROM ll_subtitle_batches s WHERE s.node_id=n.id),
             (SELECT count(*) FROM ll_analysis_reports r WHERE r.node_id=n.id)
         FROM ll_nodes n LEFT JOIN ll_accounts a ON a.id=n.account_id
         WHERE n.account_id=$1 OR $2 ORDER BY n.created_at_ms DESC",
            &[&actor.id, &(actor.role == "super_admin")],
        )
        .await?;
    let devices: Vec<_> = rows
        .iter()
        .map(|row| {
            json!({
                "id": row.get::<_, Uuid>(0),
                "name": row.get::<_, String>(1),
                "username": row.get::<_, Option<String>>(2),
                "created_at_ms": row.get::<_, i64>(3),
                "revoked_at_ms": row.get::<_, Option<i64>>(4),
                "batches": row.get::<_, i64>(5),
                "subtitle_batches": row.get::<_, i64>(6),
                "analysis_reports": row.get::<_, i64>(7),
            })
        })
        .collect();
    Ok(Json(json!({ "devices": devices })))
}

pub(crate) async fn revoke(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    if tx
        .execute(
            "UPDATE ll_nodes SET revoked_at_ms=(extract(epoch FROM clock_timestamp())*1000)::bigint
        WHERE id=$1 AND (account_id=$2 OR $3) AND revoked_at_ms IS NULL",
            &[&id, &actor.id, &(actor.role == "super_admin")],
        )
        .await?
        != 1
    {
        return Err(ApiError::not_found("unknown or revoked device"));
    }
    audit(&tx, actor.id, "revoke_device", id).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn log(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
) -> Result<Json<Value>, ApiError> {
    actor.require_super()?;
    let rows = state
        .connect()
        .await?
        .query(
            "SELECT a.username,l.action,l.target,(extract(epoch FROM l.created_at)*1000)::bigint
         FROM ll_audit l JOIN ll_accounts a ON a.id=l.actor_id ORDER BY l.id DESC LIMIT 100",
            &[],
        )
        .await?;
    let items: Vec<_> = rows
        .iter()
        .map(|row| {
            json!({
                "username": row.get::<_, String>(0),
                "action": row.get::<_, String>(1),
                "target": row.get::<_, String>(2),
                "at_ms": row.get::<_, i64>(3),
            })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

/// `GET /api/v1/recorder/me`：录制端用设备凭据查自己绑定的账号、设备与已上传数量。
///
/// 与节点上传接口共用 Bearer 凭据（被吊销的设备会在这里直接得到 401）。
pub(crate) async fn device_me(
    State(state): State<Arc<Archive>>,
    Extension(credential): Extension<nodes::NodeDigest>,
) -> Result<Json<Value>, ApiError> {
    let db = state.connect().await?;
    let node_id = nodes::active_node(&*db, credential).await?;
    let row = db
        .query_one(
            "SELECT n.id, n.name, n.created_at_ms, a.username, a.role,
                    (SELECT count(*) FROM ll_batches b WHERE b.node_id=n.id),
                    (SELECT count(*) FROM ll_subtitle_batches s WHERE s.node_id=n.id),
                    (SELECT count(*) FROM ll_analysis_reports r WHERE r.node_id=n.id)
             FROM ll_nodes n LEFT JOIN ll_accounts a ON a.id=n.account_id
             WHERE n.id=$1",
            &[&node_id],
        )
        .await?;
    let username: Option<String> = row.get(3);
    let role: Option<String> = row.get(4);
    Ok(Json(json!({
        "id": row.get::<_, Uuid>(0),
        "name": row.get::<_, String>(1),
        "created_at_ms": row.get::<_, i64>(2),
        "account": username.map(|username| json!({"username": username, "role": role})),
        "batches": row.get::<_, i64>(5),
        "subtitle_batches": row.get::<_, i64>(6),
        "analysis_reports": row.get::<_, i64>(7),
    })))
}
