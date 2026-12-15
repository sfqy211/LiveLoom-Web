//! 主播归属的维护接口（管理端）。
//!
//! 归属是「人」的属性：社团（org）与分区（division）。两者各自独立——
//! 不属于任何社团的主播是「未分类」，但仍然可以有分区。
//!
//! 这里只提供写入口，读走 `query::list_streamers` / `query::streamer_profile`。

use crate::{ApiError, Archive};
use axum::{
    extract::{Path, State},
    Json,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// 归属字段的长度上限。社团名和分区名都是人读的标签，不需要更长。
const MAX_LABEL_CHARS: usize = 60;

#[derive(Debug, Deserialize)]
pub struct ProfileRequest {
    /// 社团名。null、空串或全空白都表示「未分类」。
    #[serde(default)]
    pub org: Option<String>,
    /// 分区名。未分类的主播同样可以填。
    #[serde(default)]
    pub division: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ProfileResponse {
    pub streamer_uid: String,
    pub org: Option<String>,
    pub division: Option<String>,
}

/// 把请求里的标签规整成「有值或 None」。
///
/// 全空白视为没填；同时挡掉控制字符和超长值——它们只可能来自脚本写错，
/// 放进筛选器里会让下拉框排版崩掉。
fn clean_label(value: Option<&str>, field: &'static str) -> Result<Option<String>, ApiError> {
    let Some(text) = value else {
        return Ok(None);
    };
    let text = text.trim();
    if text.is_empty() {
        return Ok(None);
    }
    if text.chars().count() > MAX_LABEL_CHARS || text.chars().any(char::is_control) {
        return Err(ApiError::invalid_owned(format!(
            "{field} must be at most {MAX_LABEL_CHARS} characters without control characters"
        )));
    }
    Ok(Some(text.to_string()))
}

/// `PUT /api/v1/admin/streamers/{uid}/profile`
///
/// 整体替换一位主播的归属。两个字段都给 null 就是「清空归属」——
/// 这位主播会回到「未分类」，已有的分区也一起清掉（请求表达的是完整状态，
/// 不是增量的补丁，这样调用方不需要先读一次）。
pub(crate) async fn set_profile(
    State(state): State<Arc<Archive>>,
    Path(uid): Path<String>,
    Json(request): Json<ProfileRequest>,
) -> Result<Json<ProfileResponse>, ApiError> {
    let uid = uid.trim();
    if uid.is_empty() || uid.chars().any(char::is_control) {
        return Err(ApiError::invalid("invalid streamer uid"));
    }
    let org = clean_label(request.org.as_deref(), "org")?;
    let division = clean_label(request.division.as_deref(), "division")?;

    let db = state.connect().await?;
    // 只允许给已经收录的主播打标签：UID 打错时不该在库里留下一条孤立的归属记录。
    if db
        .query_opt("SELECT 1 FROM ll_sessions WHERE streamer_uid=$1 LIMIT 1", &[&uid])
        .await?
        .is_none()
    {
        return Err(ApiError::not_found("unknown streamer"));
    }

    if org.is_none() && division.is_none() {
        // 全空 = 回到未分类：删掉记录比留一条空行更干净，
        // 也让「未分类」在数据库里只有一个表示法（没有行）。
        db.execute("DELETE FROM ll_streamer_profiles WHERE streamer_uid=$1", &[&uid])
            .await?;
    } else {
        db.execute(
            "INSERT INTO ll_streamer_profiles (streamer_uid, org, division, updated_at_ms)
             VALUES ($1,$2,$3, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
             ON CONFLICT (streamer_uid) DO UPDATE
                SET org=excluded.org, division=excluded.division, updated_at_ms=excluded.updated_at_ms",
            &[&uid, &org, &division],
        )
        .await?;
    }

    Ok(Json(ProfileResponse {
        streamer_uid: uid.to_string(),
        org,
        division,
    }))
}

/// `GET /api/v1/admin/streamers/{uid}/profile`
///
/// 管理端读一位主播的归属。公开侧的名录和详情已经带了归属，
/// 这个接口是给「编辑弹窗单独打开」的场景用的，避免为了两个字段拉整页数据。
pub(crate) async fn get_profile(
    State(state): State<Arc<Archive>>,
    Path(uid): Path<String>,
) -> Result<Json<ProfileResponse>, ApiError> {
    let uid = uid.trim();
    if uid.is_empty() {
        return Err(ApiError::not_found("unknown streamer"));
    }
    let db = state.connect().await?;
    if db
        .query_opt("SELECT 1 FROM ll_sessions WHERE streamer_uid=$1 LIMIT 1", &[&uid])
        .await?
        .is_none()
    {
        return Err(ApiError::not_found("unknown streamer"));
    }
    let row = db
        .query_opt(
            "SELECT org, division FROM ll_streamer_profiles WHERE streamer_uid=$1",
            &[&uid],
        )
        .await?;
    let (org, division) = match row {
        Some(row) => (row.get::<_, Option<String>>(0), row.get::<_, Option<String>>(1)),
        None => (None, None),
    };
    Ok(Json(ProfileResponse {
        streamer_uid: uid.to_string(),
        org: crate::query::normalize_label(org),
        division: crate::query::normalize_label(division),
    }))
}
