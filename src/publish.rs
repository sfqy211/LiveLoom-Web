use crate::{archive_lock, timeline, Archive};
use liveloom_contract::Interval;
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashSet, ffi::OsString, io::ErrorKind, path::Path, path::PathBuf};
use tokio::{fs, io::AsyncWriteExt};
use tokio_postgres::Row;
use uuid::Uuid;

#[derive(Serialize)]
struct Summary {
    session_id: Uuid,
    streamer_uid: String,
    room_id: String,
    streamer_name: String,
    title: String,
    live_start_ms: i64,
    observed_until_ms: i64,
    event_count: i64,
}

impl From<&Row> for Summary {
    fn from(row: &Row) -> Self {
        Self {
            session_id: row.get("session_id"),
            streamer_uid: row.get("streamer_uid"),
            room_id: row.get("room_id"),
            streamer_name: row.get("streamer_name"),
            title: row.get("title"),
            live_start_ms: row.get("live_start_ms"),
            observed_until_ms: row.get("observed_until_ms"),
            event_count: row.get("event_count"),
        }
    }
}

#[derive(Serialize)]
struct Detail<'a> {
    #[serde(flatten)]
    summary: &'a Summary,
    coverage: Vec<Interval>,
    gaps: Vec<Interval>,
    events: Vec<Value>,
}

async fn replace_json(path: &Path, data: &impl Serialize) -> anyhow::Result<()> {
    // The per-file staging path is on the same volume as its destination.
    // Writers hold the shared DB lock. A failed write is replaced on retry.
    let stage = staging_path(path);
    let bytes = serde_json::to_vec(data)?;
    let mut file = fs::File::create(&stage).await?;
    file.write_all(&bytes).await?;
    file.sync_all().await?;
    drop(file);
    fs::rename(stage, path).await?;
    Ok(())
}

fn staging_path(path: &Path) -> PathBuf {
    let mut name = OsString::from(".");
    name.push(path.file_name().expect("archive filename"));
    name.push(".tmp");
    path.with_file_name(name)
}

async fn remove_if_present(path: &Path) -> anyhow::Result<()> {
    match fs::remove_file(path).await {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.into()),
    }
}

impl Archive {
    pub(crate) async fn publish(&self) -> anyhow::Result<()> {
        let mut db = self.connect().await?;
        let tx = db.transaction().await?;
        archive_lock(&tx).await?;
        let pending: bool = tx
            .query_one(
                "SELECT index_dirty FROM ll_publication WHERE singleton",
                &[],
            )
            .await?
            .get(0);
        if !pending {
            tx.commit().await?;
            return Ok(());
        }
        let session_dir = self.public_dir.join("sessions");
        fs::create_dir_all(&session_dir).await?;
        let dirty: HashSet<Uuid> = tx
            .query("SELECT session_id FROM ll_dirty_sessions", &[])
            .await?
            .into_iter()
            .map(|r| r.get(0))
            .collect();
        // Withdraw direct links before publishing unrelated session updates.
        for row in tx.query(
            "SELECT d.session_id FROM ll_dirty_sessions d JOIN ll_withdrawals w USING (session_id)",
            &[],
        ).await? {
            let id: Uuid = row.get(0);
            let path = session_dir.join(format!("{id}.json"));
            remove_if_present(&path).await?;
            remove_if_present(&staging_path(&path)).await?;
        }
        let rows = tx.query(
            "SELECT s.*, (SELECT count(*) FROM ll_events e WHERE e.session_id=s.session_id) AS event_count
             FROM ll_sessions s ORDER BY live_start_ms DESC, session_id", &[]).await?;
        let mut summaries = Vec::with_capacity(rows.len());
        for row in rows {
            let summary = Summary::from(&row);
            if dirty.contains(&summary.session_id) {
                let coverage: Vec<Interval> = serde_json::from_value(row.get("coverage"))?;
                let gaps =
                    timeline::gaps(summary.live_start_ms, summary.observed_until_ms, &coverage);
                let events = tx.query(
                    "SELECT message_id, event_ts_ms, kind, text FROM ll_events WHERE session_id=$1
                     ORDER BY event_ts_ms, message_id COLLATE \"C\"", &[&summary.session_id],
                ).await?.into_iter().map(|row| json!({
                    "message_id": row.get::<_, String>(0),
                    "event_ts_ms": row.get::<_, i64>(1),
                    "kind": row.get::<_, String>(2),
                    "text": row.get::<_, String>(3),
                })).collect();
                let detail = Detail {
                    summary: &summary,
                    coverage,
                    gaps,
                    events,
                };
                replace_json(
                    &session_dir.join(format!("{}.json", summary.session_id)),
                    &detail,
                )
                .await?;
            }
            summaries.push(summary);
        }
        // Publish new details before adding links to the index.
        replace_json(
            &self.public_dir.join("index.json"),
            &json!({"sessions": summaries}),
        )
        .await?;
        tx.batch_execute(
            "DELETE FROM ll_dirty_sessions; UPDATE ll_publication SET index_dirty = FALSE;",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
