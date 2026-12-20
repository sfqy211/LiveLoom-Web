//! 批次原文是可逆合并的依据。审核与入库共用场次锁，读者只看到提交前或提交后的完整场次。
use crate::{
    auth::{audit, Account},
    session_lock, ApiError, Archive,
};
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Extension, Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tokio_postgres::Transaction;
use uuid::Uuid;

pub(crate) async fn profile_lock(tx: &Transaction<'_>, uid: &str) -> Result<(), ApiError> {
    tx.query_one("SELECT pg_advisory_xact_lock(78453, hashtext($1))", &[&uid])
        .await?;
    Ok(())
}

pub(crate) async fn capture_profile(tx: &Transaction<'_>, uid: &str) -> Result<(), ApiError> {
    tx.execute(
        "INSERT INTO ll_profile_bases (streamer_uid,avatar_url,org,org_source)
        SELECT $1,p.avatar_url,p.org,p.org_source FROM (SELECT 1) AS seed
        LEFT JOIN ll_streamer_profiles p ON p.streamer_uid=$1 ON CONFLICT DO NOTHING",
        &[&uid],
    )
    .await?;
    Ok(())
}

pub(crate) async fn capture_base(tx: &Transaction<'_>, id: Uuid) -> Result<(), ApiError> {
    tx.execute(
        "INSERT INTO ll_merge_bases(session_id,original,samples,changes)
        SELECT s.session_id,to_jsonb(s),
            coalesce((SELECT jsonb_agg(o) FROM ll_online_samples o WHERE o.session_id=$1),'[]'),
            coalesce((SELECT jsonb_agg(c) FROM ll_room_changes c WHERE c.session_id=$1),'[]')
        FROM ll_sessions s WHERE session_id=$1 AND NOT EXISTS (
            SELECT 1 FROM ll_batches b JOIN ll_submissions u USING(batch_id) WHERE b.session_id=$1
        ) ON CONFLICT DO NOTHING",
        &[&id],
    )
    .await?;
    Ok(())
}

async fn rebuild_profile(tx: &Transaction<'_>, uid: &str) -> Result<(), ApiError> {
    // 公会字段缺省和显式 null 的含义不同。人工编辑优先，其他场次的较新资料也须保留。
    tx.execute("WITH source AS (
        SELECT b.*,
         (SELECT payload->>'avatar_url' FROM ll_submissions
          WHERE included AND payload->>'streamer_uid'=$1 AND payload ? 'avatar_url'
            AND sequence>b.avatar_sequence ORDER BY sequence DESC LIMIT 1) AS avatar,
         (SELECT payload FROM ll_submissions WHERE included AND payload->>'streamer_uid'=$1
          AND payload ? 'guild' ORDER BY sequence DESC LIMIT 1) AS guild_batch
        FROM ll_profile_bases b WHERE streamer_uid=$1)
        UPDATE ll_streamer_profiles p SET
        avatar_url=coalesce(source.avatar,source.avatar_url),
        org=CASE WHEN p.org_source='manual' OR (source.org_source IS NULL AND btrim(source.org)<>'') THEN p.org
                 WHEN source.guild_batch IS NULL THEN source.org
                 ELSE nullif(btrim(source.guild_batch->>'guild'),'') END,
        org_source=CASE WHEN p.org_source='manual' OR (source.org_source IS NULL AND btrim(source.org)<>'') THEN p.org_source
                 WHEN source.guild_batch IS NULL THEN source.org_source
                 WHEN nullif(btrim(source.guild_batch->>'guild'),'') IS NULL THEN NULL
                 ELSE 'auto' END
        FROM source WHERE p.streamer_uid=$1",&[&uid]).await?;
    Ok(())
}

async fn rebuild(tx: &Transaction<'_>, id: Uuid) -> Result<(), ApiError> {
    tx.execute(
        "DELETE FROM ll_events WHERE session_id=$1 AND from_submission",
        &[&id],
    )
    .await?;
    tx.execute("DELETE FROM ll_overview_hours WHERE session_id=$1", &[&id])
        .await?;
    tx.execute("DELETE FROM ll_online_samples WHERE session_id=$1", &[&id])
        .await?;
    tx.execute("DELETE FROM ll_room_changes WHERE session_id=$1", &[&id])
        .await?;
    let legacy=tx.execute("UPDATE ll_sessions s SET
        observed_until_ms=o.observed_until_ms,ended=o.ended,live_end_ms=o.live_end_ms,
        end_source=o.end_source,watched=o.watched,likes=o.likes,cover_url=o.cover_url
        FROM ll_merge_bases b CROSS JOIN LATERAL jsonb_populate_record(NULL::ll_sessions,b.original) o
        WHERE s.session_id=$1 AND b.session_id=$1",&[&id]).await?;
    if legacy > 0 {
        tx.execute(
            "INSERT INTO ll_online_samples SELECT o.* FROM ll_merge_bases b
            CROSS JOIN LATERAL jsonb_populate_recordset(NULL::ll_online_samples,b.samples) o
            WHERE b.session_id=$1",
            &[&id],
        )
        .await?;
        tx.execute(
            "INSERT INTO ll_room_changes SELECT c.* FROM ll_merge_bases b
            CROSS JOIN LATERAL jsonb_populate_recordset(NULL::ll_room_changes,b.changes) c
            WHERE b.session_id=$1",
            &[&id],
        )
        .await?;
        tx.execute("INSERT INTO ll_overview_hours(session_id,hour_ms,events,entries,chats,gifts)
            SELECT session_id,event_ts_ms/3600000*3600000,count(*),
             count(*) FILTER(WHERE event_type='entry'),count(*) FILTER(WHERE event_type='danmaku'),
             count(*) FILTER(WHERE category='gift') FROM ll_events WHERE session_id=$1 GROUP BY 1,2",&[&id]).await?;
    } else {
        // 保留管理入口和整场撤回标记。最后一份来源移除时，公开查询隐藏空场次。
        tx.execute(
            "UPDATE ll_sessions SET merge_empty=true,observed_until_ms=live_start_ms,
            ended=false,live_end_ms=NULL,end_source=NULL,watched=NULL,likes=NULL,cover_url=NULL
            WHERE session_id=$1",
            &[&id],
        )
        .await?;
    }
    let mut after = 0i64;
    loop {
        let rows = tx
            .query(
                "SELECT sequence,payload FROM ll_submissions u JOIN ll_batches b USING(batch_id)
            WHERE b.session_id=$1 AND included AND sequence>$2 ORDER BY sequence LIMIT 16",
                &[&id, &after],
            )
            .await?;
        if rows.is_empty() {
            break;
        }
        for row in rows {
            after = row.get(0);
            let batch = serde_json::from_value(row.get(1))?;
            Archive::apply_batch(tx, id, &batch).await?;
        }
    }
    Ok(())
}

#[derive(Deserialize)]
pub(crate) struct Filter {
    session_id: Option<Uuid>,
    offset: Option<i64>,
}

pub(crate) async fn list(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Query(filter): Query<Filter>,
) -> Result<Json<Value>, ApiError> {
    let owner = (actor.role == "contributor").then_some(actor.id);
    let offset = filter.offset.unwrap_or(0).max(0);
    let db = state.connect().await?;
    let rows = db
        .query(
            "SELECT b.batch_id,b.session_id,coalesce(u.payload->>'title',s.title),
            coalesce(u.payload->>'streamer_name',s.streamer_name),a.username,n.name,
            (extract(epoch FROM u.received_at)*1000)::bigint,u.included,
            jsonb_array_length(u.payload->'events'),u.payload->'events'->0->>'content',
            u.payload->'events'->0->>'type',b.node_id
        FROM ll_batches b JOIN ll_sessions s USING(session_id)
        LEFT JOIN ll_submissions u USING(batch_id)
        LEFT JOIN ll_nodes n ON n.id=b.node_id LEFT JOIN ll_accounts a ON a.id=n.account_id
        WHERE ($1::uuid IS NULL OR b.session_id=$1) AND ($2::uuid IS NULL OR a.id=$2)
        ORDER BY u.sequence DESC NULLS LAST,b.batch_id LIMIT 31 OFFSET $3",
            &[&filter.session_id, &owner, &offset],
        )
        .await?;
    let items: Vec<_> = rows
        .iter()
        .take(30)
        .map(|row| {
            json!({
                "id": row.get::<_, Uuid>(0),
                "session_id": row.get::<_, Uuid>(1),
                "title": row.get::<_, String>(2),
                "streamer": row.get::<_, String>(3),
                "username": row.get::<_, Option<String>>(4),
                "device": row.get::<_, Option<String>>(5),
                "received_at_ms": row.get::<_, Option<i64>>(6),
                "included": row.get::<_, Option<bool>>(7),
                "event_count": row.get::<_, Option<i32>>(8),
                "sample": row.get::<_, Option<String>>(9),
                "event_type": row.get::<_, Option<String>>(10),
                "device_id": row.get::<_, Option<Uuid>>(11),
            })
        })
        .collect();
    Ok(Json(json!({ "items": items, "has_more": rows.len() > 30 })))
}

pub(crate) async fn detail(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let owner = (actor.role == "contributor").then_some(actor.id);
    let row = state
        .connect()
        .await?
        .query_opt(
            "SELECT u.payload FROM ll_submissions u
        JOIN ll_batches b USING(batch_id) LEFT JOIN ll_nodes n ON n.id=b.node_id
        WHERE u.batch_id=$1 AND ($2::uuid IS NULL OR n.account_id=$2)",
            &[&id, &owner],
        )
        .await?
        .ok_or_else(|| ApiError::not_found("submission unavailable"))?;
    Ok(Json(row.get(0)))
}

#[derive(Deserialize)]
pub(crate) struct Decision {
    included: bool,
}

pub(crate) async fn moderate(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<Account>,
    Path(batch_id): Path<Uuid>,
    Json(input): Json<Decision>,
) -> Result<StatusCode, ApiError> {
    if actor.role != "admin" && actor.role != "super_admin" {
        return Err(ApiError::forbidden());
    }
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let row=tx.query_opt("SELECT b.session_id,s.streamer_uid FROM ll_batches b
        JOIN ll_sessions s USING(session_id) JOIN ll_submissions u USING(batch_id) WHERE batch_id=$1",
        &[&batch_id]).await?.ok_or_else(||ApiError::not_found("submission unavailable"))?;
    let id: Uuid = row.get(0);
    let uid: String = row.get(1);
    session_lock(&tx, &id).await?;
    let changed = tx
        .execute(
            "UPDATE ll_submissions SET included=$2 WHERE batch_id=$1 AND included<>$2",
            &[&batch_id, &input.included],
        )
        .await?;
    if changed > 0 {
        rebuild(&tx, id).await?;
        profile_lock(&tx, &uid).await?;
        rebuild_profile(&tx, &uid).await?;
        let action = if input.included {
            "include_submission"
        } else {
            "exclude_submission"
        };
        audit(&tx, actor.id, action, batch_id).await?;
    }
    tx.commit().await?;
    drop(db);
    state.cache.invalidate().await;
    Ok(StatusCode::NO_CONTENT)
}
