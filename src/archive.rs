use crate::{archive_lock, events, nodes, timeline, ApiError, Archive};
use axum::http::StatusCode;
use liveloom_contract::{session_id, Batch};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use uuid::Uuid;

impl Archive {
    pub(crate) async fn ingest(
        &self,
        batch: Batch,
        credential: nodes::NodeDigest,
    ) -> Result<(Uuid, bool), ApiError> {
        let mut db = self.connect().await?;
        let tx = db.transaction().await?;
        archive_lock(&tx).await?;
        let node_id = nodes::active_node(&tx, credential).await?;
        timeline::validate(&batch)?;
        let id = session_id(&batch.streamer_uid, batch.live_start_ms, 0);
        let digest = Sha256::digest(serde_json::to_vec(&batch)?).to_vec();
        if tx
            .query_opt("SELECT 1 FROM ll_withdrawals WHERE session_id=$1", &[&id])
            .await?
            .is_some()
        {
            return Err(ApiError(StatusCode::GONE, "session withdrawn"));
        }
        if let Some(row) = tx
            .query_opt(
                "SELECT digest FROM ll_batches WHERE batch_id=$1",
                &[&batch.batch_id],
            )
            .await?
        {
            if row.get::<_, Vec<u8>>(0) != digest {
                return Err(ApiError::conflict(
                    "batch_id reused for a different payload",
                ));
            }
            tx.commit().await?;
            return Ok((id, true));
        }
        let row = tx
            .query_opt(
                "SELECT room_id, observed_until_ms FROM ll_sessions WHERE session_id=$1",
                &[&id],
            )
            .await?;
        let mut observed_until = batch.live_start_ms;
        if let Some(row) = row {
            if row.get::<_, String>("room_id") != batch.room_id {
                return Err(ApiError::conflict("room_id conflicts with session"));
            }
            observed_until = row.get("observed_until_ms");
        }
        // 归档的终点只由 B 站事件时间决定：最晚一条消息的时间 +1ms。
        // 没有覆盖区间，也就没有各节点本机时钟参与。
        if let Some(last) = batch
            .events
            .iter()
            .filter_map(|event| timeline::event_millis(event.timestamp).ok())
            .max()
        {
            observed_until = observed_until.max(last + 1);
        }
        tx.execute(
            "INSERT INTO ll_sessions (session_id, streamer_uid, room_id, streamer_name, title, live_start_ms, observed_until_ms)
             VALUES ($1,$2,$3,$4,$5,$6,$7)
             ON CONFLICT (session_id) DO UPDATE SET observed_until_ms=excluded.observed_until_ms",
            &[&id, &batch.streamer_uid, &batch.room_id, &batch.streamer_name, &batch.title, &batch.live_start_ms, &observed_until],
        ).await?;

        // 事件整条存进 jsonb：公开归档就是共享内核的 DanmakuEvent，网页端
        // 与客户端渲染同一个对象。事件类型、归类、发送者与时间单独成列，
        // 供过滤、排序与按用户查询使用。
        let events = batch
            .events
            .iter()
            .map(|event| {
                Ok(json!({
                    "message_id": event.id,
                    "event_type": event.event_type,
                    "category": events::category_of(&event.event_type),
                    // uid 来自共享内核的 u64，B 站 uid 远小于 i64::MAX。
                    "uid": event.uid as i64,
                    "username": event.username,
                    "event_ts_ms": timeline::event_millis(event.timestamp)?,
                    "payload": event,
                }))
            })
            .collect::<Result<Vec<_>, ApiError>>()?;
        let events = Value::Array(events);
        let conflict = tx
            .query_opt(
                "SELECT 1 FROM jsonb_to_recordset($2) AS incoming(message_id text, payload jsonb)
             JOIN ll_events e ON e.session_id=$1 AND e.message_id=incoming.message_id
             WHERE e.payload IS DISTINCT FROM incoming.payload
             LIMIT 1",
                &[&id, &events],
            )
            .await?;
        if conflict.is_some() {
            return Err(ApiError::conflict("message_id has conflicting content"));
        }
        tx.execute(
            "INSERT INTO ll_events (session_id,message_id,event_type,category,uid,username,event_ts_ms,payload)
             SELECT $1, message_id, event_type, category, uid, username, event_ts_ms, payload
             FROM jsonb_to_recordset($2)
             AS incoming(message_id text, event_type text, category text, uid bigint, username text, event_ts_ms bigint, payload jsonb)
             ON CONFLICT (session_id,message_id) DO NOTHING",
            &[&id, &events],
        )
        .await?;
        tx.execute(
            "INSERT INTO ll_batches (batch_id, session_id, digest, node_id) VALUES ($1,$2,$3,$4)",
            &[&batch.batch_id, &id, &digest, &node_id],
        )
        .await?;
        tx.commit().await?;
        Ok((id, false))
    }

    pub(crate) async fn withdraw(&self, id: Uuid) -> Result<(), ApiError> {
        let mut db = self.connect().await?;
        let tx = db.transaction().await?;
        archive_lock(&tx).await?;
        let count = tx
            .execute("DELETE FROM ll_sessions WHERE session_id=$1", &[&id])
            .await?;
        if count == 0
            && tx
                .query_opt("SELECT 1 FROM ll_withdrawals WHERE session_id=$1", &[&id])
                .await?
                .is_none()
        {
            return Err(ApiError(StatusCode::NOT_FOUND, "unknown session"));
        }
        tx.execute(
            "INSERT INTO ll_withdrawals VALUES ($1) ON CONFLICT DO NOTHING",
            &[&id],
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
