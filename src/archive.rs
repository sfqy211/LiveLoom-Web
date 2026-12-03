use crate::{archive_lock, nodes, timeline, ApiError, Archive};
use axum::http::StatusCode;
use liveloom_contract::{session_id, Batch, Interval};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio_postgres::Transaction;
use uuid::Uuid;

async fn mark_dirty(tx: &Transaction<'_>, id: Uuid) -> Result<(), ApiError> {
    tx.execute(
        "INSERT INTO ll_dirty_sessions VALUES ($1) ON CONFLICT DO NOTHING",
        &[&id],
    )
    .await?;
    tx.execute("UPDATE ll_publication SET index_dirty = TRUE", &[])
        .await?;
    Ok(())
}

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
                "SELECT room_id, coverage, observed_until_ms FROM ll_sessions WHERE session_id=$1",
                &[&id],
            )
            .await?;
        let mut coverage: Vec<Interval> = Vec::new();
        let mut observed_until = batch.live_start_ms;
        if let Some(row) = row {
            if row.get::<_, String>("room_id") != batch.room_id {
                return Err(ApiError::conflict("room_id conflicts with session"));
            }
            coverage = serde_json::from_value(row.get::<_, Value>("coverage"))?;
            observed_until = row.get("observed_until_ms");
        }
        coverage.extend(batch.coverage);
        let coverage = timeline::merge(coverage);
        if let Some(last) = coverage.last() {
            observed_until = observed_until.max(last.end_ms);
        }
        if let Some(last) = batch.events.iter().map(|event| event.event_ts_ms).max() {
            observed_until = observed_until.max(last + 1);
        }
        tx.execute(
            "INSERT INTO ll_sessions (session_id, streamer_uid, room_id, streamer_name, title, live_start_ms, observed_until_ms, coverage)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             ON CONFLICT (session_id) DO UPDATE SET observed_until_ms=excluded.observed_until_ms, coverage=excluded.coverage",
            &[&id, &batch.streamer_uid, &batch.room_id, &batch.streamer_name, &batch.title, &batch.live_start_ms, &observed_until, &serde_json::to_value(coverage)?],
        ).await?;

        let events = serde_json::to_value(batch.events)?;
        let conflict = tx.query_opt(
            "SELECT 1 FROM jsonb_to_recordset($2) AS incoming(message_id text, event_ts_ms bigint, kind text, text text)
             JOIN ll_events e ON e.session_id=$1 AND e.message_id=incoming.message_id
             WHERE (e.event_ts_ms, e.kind, e.text) IS DISTINCT FROM (incoming.event_ts_ms, incoming.kind, incoming.text)
             LIMIT 1", &[&id, &events],
        ).await?;
        if conflict.is_some() {
            return Err(ApiError::conflict("message_id has conflicting content"));
        }
        tx.execute(
            "INSERT INTO ll_events (session_id,message_id,event_ts_ms,kind,text)
             SELECT $1, message_id,event_ts_ms,kind,text FROM jsonb_to_recordset($2)
             AS incoming(message_id text,event_ts_ms bigint,kind text,text text)
             ON CONFLICT (session_id,message_id) DO NOTHING",
            &[&id, &events],
        )
        .await?;
        tx.execute(
            "INSERT INTO ll_batches (batch_id, session_id, digest, node_id) VALUES ($1,$2,$3,$4)",
            &[&batch.batch_id, &id, &digest, &node_id],
        )
        .await?;
        mark_dirty(&tx, id).await?;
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
        mark_dirty(&tx, id).await?;
        tx.commit().await?;
        Ok(())
    }
}
