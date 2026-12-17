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
use serde::{Deserialize, Deserializer, Serialize};
use std::sync::Arc;

/// 归属字段的长度上限。社团名和分区名都是人读的标签，不需要更长。
const MAX_LABEL_CHARS: usize = 60;

/// 把字段区分成「没传」「传了 null」「传了值」三种状态。
///
/// 管理端编辑归属时只提交 org / division，不会带 avatar_url——不能因此把录制端
/// 抓到的头像抹掉。所以缺失 = 保留原值，显式 null = 清空，字符串 = 覆盖。
fn double_option<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(Some)
}

#[derive(Debug, Deserialize)]
pub struct ProfileRequest {
    /// 社团名。null、空串或全空白都表示「未分类」。
    #[serde(default)]
    pub org: Option<String>,
    /// 分区名。未分类的主播同样可以填。
    #[serde(default)]
    pub division: Option<String>,
    /// 头像地址。录制端抓到会自动写；也允许管理员手填一个地址。
    /// 缺省表示保留原值，null 表示清空。
    #[serde(default, deserialize_with = "double_option")]
    pub avatar_url: Option<Option<String>>,
}

#[derive(Debug, Serialize)]
pub struct ProfileResponse {
    pub streamer_uid: String,
    pub org: Option<String>,
    pub division: Option<String>,
    pub avatar_url: Option<String>,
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
    // 头像只接受 http(s)：写进 <img src> 的东西不做协议校验会留下注入面。
    // 字段缺省时 request.avatar_url 是 None（保留原值）；显式 null 是 Some(None)（清空）。
    let avatar_update = match request.avatar_url {
        None => None,
        Some(raw) => Some(
            clean_label(raw.as_deref(), "avatar_url")?
                .filter(|url| url.starts_with("https://") || url.starts_with("http://")),
        ),
    };

    let db = state.connect().await?;
    // 只允许给已经收录的主播打标签：UID 打错时不该在库里留下一条孤立的归属记录。
    if db
        .query_opt(
            "SELECT 1 FROM ll_sessions WHERE streamer_uid=$1 LIMIT 1",
            &[&uid],
        )
        .await?
        .is_none()
    {
        return Err(ApiError::not_found("unknown streamer"));
    }

    let avatar_url = match avatar_update {
        None => {
            // 没传头像（管理端编辑归属的常态）：只改 org / division，保留录制端写好的头像。
            if org.is_none() && division.is_none() {
                db.execute(
                    "DELETE FROM ll_streamer_profiles WHERE streamer_uid=$1",
                    &[&uid],
                )
                .await?;
            } else {
                db.execute(
                    "INSERT INTO ll_streamer_profiles (streamer_uid, org, division, updated_at_ms)
                     VALUES ($1,$2,$3, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
                     ON CONFLICT (streamer_uid) DO UPDATE
                        SET org=excluded.org, division=excluded.division,
                            updated_at_ms=excluded.updated_at_ms",
                    &[&uid, &org, &division],
                )
                .await?;
            }
            db.query_opt(
                "SELECT avatar_url FROM ll_streamer_profiles WHERE streamer_uid=$1",
                &[&uid],
            )
            .await?
            .and_then(|row| row.get::<_, Option<String>>(0))
        }
        Some(avatar_url) => {
            if org.is_none() && division.is_none() && avatar_url.is_none() {
                // 全空 = 回到未分类：删掉记录比留一条空行更干净，
                // 也让「未分类」在数据库里只有一个表示法（没有行）。
                db.execute(
                    "DELETE FROM ll_streamer_profiles WHERE streamer_uid=$1",
                    &[&uid],
                )
                .await?;
            } else {
                db.execute(
                    "INSERT INTO ll_streamer_profiles (streamer_uid, org, division, avatar_url, updated_at_ms)
                     VALUES ($1,$2,$3,$4, (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
                     ON CONFLICT (streamer_uid) DO UPDATE
                        SET org=excluded.org, division=excluded.division,
                            avatar_url=excluded.avatar_url, updated_at_ms=excluded.updated_at_ms",
                    &[&uid, &org, &division, &avatar_url],
                )
                .await?;
            }
            avatar_url
        }
    };

    Ok(Json(ProfileResponse {
        streamer_uid: uid.to_string(),
        org,
        division,
        avatar_url,
    }))
}
