//! 每个已结束的歌声区间独立入库，使用采集侧的 Unix 毫秒时间。
use crate::{nodes, session_lock, subtitles, ApiError, Archive};
use axum::{
    extract::{rejection::JsonRejection, State},
    Extension, Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Song {
    song_id: Uuid,
    protocol_version: u32,
    streamer_uid: String,
    room_id: String,
    streamer_name: String,
    title: String,
    live_start_ms: i64,
    start_ms: i64,
    end_ms: i64,
    singing_ms: i64,
    needs_review: bool,
    #[serde(default, rename = "recognition")]
    _recognition: Option<Value>,
    title_guess: Option<String>,
    performance_type: Option<String>,
    evidence: Option<Value>,
}

pub(crate) async fn ingest(
    State(state): State<Arc<Archive>>,
    Extension(credential): Extension<nodes::NodeDigest>,
    payload: Result<Json<Value>, JsonRejection>,
) -> Result<Json<Value>, ApiError> {
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    let node = nodes::active_node(&tx, credential).await?;
    let Json(value) = payload.map_err(|e| ApiError::invalid_owned(e.body_text()))?;
    subtitles::reject_credentials(&value)?;
    let digest = Sha256::digest(serde_json::to_vec(&value)?).to_vec();
    let song: Song = serde_json::from_value(value.clone())
        .map_err(|e| ApiError::invalid_owned(e.to_string()))?;
    if song.protocol_version > liveloom_contract::PROTOCOL_VERSION
        || !subtitles::valid_decimal_id(&song.streamer_uid)
        || !subtitles::valid_decimal_id(&song.room_id)
        || !subtitles::bounded_text(&song.streamer_name, 512)
        || !subtitles::bounded_text(&song.title, 2048)
        || ![song.live_start_ms, song.start_ms, song.end_ms]
            .into_iter()
            .all(danmaku_kit::timeline::is_valid_unix_millis)
        || song.start_ms < song.live_start_ms
        || song.end_ms <= song.start_ms
        || !(1..=song.end_ms - song.start_ms).contains(&song.singing_ms)
    {
        return Err(ApiError::invalid("invalid song interval or session"));
    }
    let id = liveloom_contract::session_id(&song.streamer_uid, song.live_start_ms, 0);
    session_lock(&tx, &id).await?;
    if tx
        .query_opt("SELECT 1 FROM ll_withdrawals WHERE session_id=$1", &[&id])
        .await?
        .is_some()
    {
        return Err(ApiError::gone("session withdrawn"));
    }
    subtitles::ensure_session(
        &tx,
        id,
        &song.streamer_uid,
        &song.room_id,
        &song.streamer_name,
        &song.title,
        song.live_start_ms,
        true,
    )
    .await?;
    let kind = song.performance_type.as_deref().unwrap_or("unknown");
    if !matches!(
        kind,
        "unknown"
            | "live_cover"
            | "original_playback"
            | "sing_along"
            | "live_original"
            | "instrumental"
    ) || song
        .title_guess
        .as_ref()
        .is_some_and(|t| !subtitles::bounded_text(t, 512))
        || song
            .evidence
            .as_ref()
            .is_some_and(|v| !v.is_object() || v.to_string().len() > 4096)
    {
        return Err(ApiError::invalid("invalid song evidence"));
    }
    let run = crate::recognition::register(&tx, id, node, "song", &value).await?;
    let inserted = tx
        .execute(
            "INSERT INTO ll_songs(song_id, session_id, node_id, digest, start_ms, end_ms, singing_ms, needs_review,run_id,title_guess,performance_type,evidence)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (song_id) DO NOTHING",
            &[
                &song.song_id,
                &id,
                &node,
                &digest,
                &song.start_ms,
                &song.end_ms,
                &song.singing_ms,
                &song.needs_review,
                &run,&song.title_guess,&kind,&song.evidence.unwrap_or_else(||json!({})),
            ],
        )
        .await?;
    if inserted == 0 {
        let row = tx
            .query_one(
                "SELECT digest FROM ll_songs WHERE song_id=$1",
                &[&song.song_id],
            )
            .await?;
        if row.get::<_, Vec<u8>>(0) != digest {
            return Err(ApiError::conflict("song_id reused for a different payload"));
        }
    } else {
        tx.execute(
            "UPDATE ll_sessions SET observed_until_ms=greatest(observed_until_ms,$2)
             WHERE session_id=$1",
            &[&id, &song.end_ms],
        )
        .await?;
    }
    tx.commit().await?;
    Ok(Json(json!({"session_id":id,"duplicate":inserted==0})))
}

/// 一条源行的区间（合并算法的输入）。
#[derive(Clone)]
pub(crate) struct Interval {
    pub song_id: Uuid,
    /// 贡献者：同一个人的多个版本不合并。
    pub source: Uuid,
    pub start: i64,
    pub end: i64,
    pub sung: i64,
    pub review: bool,
    pub title: Option<String>,
    pub kind: String,
}

impl Interval {
    pub(crate) fn new(
        song_id: Uuid,
        source: Uuid,
        start: i64,
        end: i64,
        sung: i64,
        title: Option<String>,
        kind: String,
    ) -> Self {
        Self {
            song_id,
            source,
            start,
            end,
            sung,
            review: false,
            title,
            kind,
        }
    }
}

impl Interval {
    fn compatible(&self, other: &Self) -> bool {
        let overlap = self.end.min(other.end) - self.start.max(other.start);
        let total = self.end.max(other.end) - self.start.min(other.start);
        self.source != other.source
            && overlap as f64 >= total as f64 * 0.60
            && (self.title.is_none() || other.title.is_none() || self.title == other.title)
            && (self.kind == "unknown" || other.kind == "unknown" || self.kind == other.kind)
    }
}

fn median(mut times: Vec<i64>) -> i64 {
    times.sort_unstable();
    let mid = times.len() / 2;
    (times[mid] + times[(times.len() - 1) / 2]) / 2
}

/// 合并后的一个演唱区间。合并区间没有稳定 ID：它由组内源行（`song_ids`）共同定义。
#[derive(Clone)]
pub(crate) struct Merged {
    /// 合并进这个区间的全部源行，按贡献者去重后每组至多一条。
    pub song_ids: Vec<Uuid>,
    pub start_ms: i64,
    pub end_ms: i64,
    pub singing_ms: i64,
    pub title_guess: Option<String>,
    pub performance_type: String,
    pub source_count: usize,
    pub needs_review: bool,
}

impl Merged {
    /// 对外的区间字段（不含识别结果）。
    pub fn json(&self) -> Value {
        json!({
            "start_ms": self.start_ms,
            "end_ms": self.end_ms,
            "singing_ms": self.singing_ms,
            "title_guess": self.title_guess,
            "performance_type": self.performance_type,
            "source_count": self.source_count,
            "needs_review": self.needs_review
        })
    }
}

pub(crate) fn merge(items: Vec<Interval>) -> Vec<Merged> {
    let mut groups: Vec<Vec<Interval>> = Vec::new();
    for mut item in items {
        let mut matched = None;
        for (i, group) in groups.iter_mut().enumerate().rev() {
            if !group.iter().any(|other| other.end > item.start) {
                continue;
            }
            if group.iter().all(|other| item.compatible(other)) && matched.is_none() {
                matched = Some(i);
            } else {
                item.review = true;
                group[0].review = true;
            }
        }
        if let Some(i) = matched {
            groups[i].push(item);
        } else {
            groups.push(vec![item]);
        }
    }
    let mut result: Vec<_> = groups
        .into_iter()
        .map(|group| {
            let start = median(group.iter().map(|x| x.start).collect());
            let end = median(group.iter().map(|x| x.end).collect());
            let kind = group
                .iter()
                .find(|x| x.kind != "unknown")
                .map(|x| x.kind.as_str())
                .unwrap_or("unknown");
            let title = group.iter().find_map(|x| x.title.as_deref());
            let uncertain = group.iter().any(|x| {
                x.review || (x.start - start).abs() > 15_000 || (x.end - end).abs() > 15_000
            });
            let singing = median(group.iter().map(|x| x.sung).collect()).min(end - start);
            Merged {
                song_ids: group.iter().map(|x| x.song_id).collect(),
                start_ms: start,
                end_ms: end,
                singing_ms: singing,
                title_guess: title.map(str::to_string),
                performance_type: kind.to_string(),
                source_count: group.len(),
                needs_review: uncertain,
            }
        })
        .collect();
    result.sort_by_key(|row| row.start_ms);
    result
}

/// 每个场次、每个贡献者选一个演唱版本（pinned 优先、其次最新；排除 withdrawn），
/// 不同贡献人重叠 ≥60% 且标题/类型兼容的区间合并成一个。
pub(crate) async fn consensus(
    db: &impl tokio_postgres::GenericClient,
    id: Uuid,
    run: Option<Uuid>,
) -> Result<Vec<Merged>, ApiError> {
    // A contributor's other devices cannot multiply their weight. Keep all raw runs for inspection.
    let rows=db.query("WITH chosen AS (
	SELECT DISTINCT ON (contributor_id) id,contributor_id FROM ll_recognition_runs
	WHERE session_id=$1 AND kind='song' AND NOT withdrawn AND ($2::uuid IS NULL OR id=$2)
	ORDER BY contributor_id,pinned DESC,created_at DESC,id)
        SELECT song_id,contributor_id,start_ms,end_ms,singing_ms,needs_review,title_guess,performance_type
        FROM ll_songs JOIN chosen ON run_id=id WHERE session_id=$1 ORDER BY start_ms,end_ms,song_id",
        &[&id,&run]).await?;
    Ok(merge(
        rows.iter()
            .map(|r| Interval {
                song_id: r.get(0),
                source: r.get(1),
                start: r.get(2),
                end: r.get(3),
                sung: r.get(4),
                review: r.get(5),
                title: r.get(6),
                kind: r.get(7),
            })
            .collect(),
    ))
}

/// 给一组合并区间附上识别结果（`identification` 字段）。
pub(crate) async fn with_identification(
    db: &impl tokio_postgres::GenericClient,
    groups: &[Merged],
) -> Result<Vec<Value>, ApiError> {
    let ids: Vec<Uuid> = groups
        .iter()
        .flat_map(|g| g.song_ids.iter().copied())
        .collect();
    let matches = crate::songbook::load_matches(db, &ids).await?;
    Ok(groups
        .iter()
        .map(|group| {
            let mut row = group.json();
            row["identification"] =
                crate::songbook::identify_group(&group.song_ids, &matches).json();
            row
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consensus_rejects_transitive_joins_and_preserves_disagreements() {
        let make = |start| Interval {
            song_id: Uuid::new_v4(),
            start,
            end: start + 100_000,
            source: Uuid::new_v4(),
            sung: 80_000,
            review: false,
            title: None,
            kind: "unknown".into(),
        };
        let result = merge(vec![make(0), make(20_000), make(40_000)]);
        assert_eq!(result.len(), 2);
        assert_eq!(result[0].start_ms, 10_000);
        assert_eq!(result[0].source_count, 2);
        assert_eq!(result[0].song_ids.len(), 2);
        assert_eq!(result[0].json()["start_ms"], 10_000);
        assert_eq!(result[0].json()["source_count"], 2);
        assert!(result[1].needs_review);
    }
}
