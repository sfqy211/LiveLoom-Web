//! 演唱识别的后台 worker 与重算路径。
//!
//! 每轮取最多 [`WORKER_BATCH`] 条「待处理 / 过期且非人工决定」的源行（只看被选用的版本，
//! 见 [`sources_cte`]），装载字幕、在 `spawn_blocking` 里跑纯匹配算法，再把结果写回
//! `ll_song_matches` 并盖上当前曲库版本。曲库索引缓存在内存里，`library_revision` 变化时重建。
//!
//! 测试关闭 worker，由管理接口 `rescan` / `reset` / `confirm` 同步走同一条路径。

use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tokio_postgres::{GenericClient, Transaction};
use uuid::Uuid;

use crate::{
    songbook_lyrics::LyricProvider,
    songbook_match::{
        self, LibraryIndex, LibrarySong, Query, Segment, Status, ANNOUNCE_WINDOW_MS, SCORE_PAD_MS,
    },
    ApiError, Archive,
};

/// worker 每轮最多处理的源行数。
pub(crate) const WORKER_BATCH: usize = 50;
/// 同步重算（rescan）单个请求最多处理的行数，其余留给 worker。
pub(crate) const RESCAN_LIMIT: usize = 500;
/// 装载字幕的正文上限（字符数），超出即截断。
const MAX_SUBTITLE_CHARS: usize = 20_000;
const REVISION_KEY: &str = "library_revision";
/// 有事做时两秒一轮，空闲时十秒一轮。
const BUSY_DELAY: Duration = Duration::from_secs(2);
const IDLE_DELAY: Duration = Duration::from_secs(10);

/// CTE：被选用的演唱版本（每个场次、每个贡献者一个：pinned 优先、其次最新；排除 withdrawn）。
/// 只有这些版本下的源行参与识别、统计与复核。
pub(crate) const CHOSEN_CTE: &str = "chosen AS (
    SELECT DISTINCT ON (session_id,contributor_id) id,session_id FROM ll_recognition_runs
    WHERE kind='song' AND NOT withdrawn
    ORDER BY session_id,contributor_id,pinned DESC,created_at DESC,id)";

/// `WITH chosen, sources`：被选用的版本及其下全部源行，列同 [`SOURCE_COLUMNS`]。
pub(crate) fn sources_cte() -> String {
    format!(
        "WITH {CHOSEN_CTE}, sources AS (
    SELECT s.song_id,s.session_id,s.start_ms,s.end_ms,s.singing_ms,s.title_guess,s.performance_type,
           s.run_id,r.contributor_id,(r.meta->>'input_subtitle_run_id')::uuid AS input_subtitle_run
    FROM ll_songs s JOIN chosen c ON c.id=s.run_id JOIN ll_recognition_runs r ON r.id=s.run_id)"
    )
}

/// 与 [`Source::from_row`] 列序一致。用于 `ll_songs s JOIN ll_recognition_runs r`。
pub(crate) const SOURCE_COLUMNS: &str = "s.song_id,s.session_id,s.start_ms,s.end_ms,s.singing_ms,s.title_guess,s.performance_type,s.run_id,(r.meta->>'input_subtitle_run_id')::uuid";
/// 同上，用于 `FROM sources s`（CTE 已算好 input_subtitle_run）。带别名，避免与 JOIN 到的表重名。
pub(crate) const SOURCE_COLUMNS_CTE: &str = "s.song_id,s.session_id,s.start_ms,s.end_ms,s.singing_ms,s.title_guess,s.performance_type,s.run_id,s.input_subtitle_run";

/// 被选用版本里的一条演唱源行。
#[derive(Clone, Debug)]
pub(crate) struct Source {
    pub song_id: Uuid,
    pub session_id: Uuid,
    pub start_ms: i64,
    pub end_ms: i64,
    pub singing_ms: i64,
    pub title_guess: Option<String>,
    pub input_subtitle_run: Option<Uuid>,
}

impl Source {
    /// 列序见 [`SOURCE_COLUMNS`]（`performance_type` / `run_id` 这里用不到，跳过）。
    pub(crate) fn from_row(row: &tokio_postgres::Row) -> Self {
        Self {
            song_id: row.get(0),
            session_id: row.get(1),
            start_ms: row.get(2),
            end_ms: row.get(3),
            singing_ms: row.get(4),
            title_guess: row.get(5),
            input_subtitle_run: row.get(8),
        }
    }
}

/// 一条源行的识别结果。
pub(crate) struct Matched {
    pub song_id: Uuid,
    pub status: Status,
    pub score: f32,
    /// 最高候选；`none` 为空。
    pub library_song_id: Option<Uuid>,
    pub candidates: Value,
    pub evidence: Value,
}

impl Status {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Status::Auto => "auto",
            Status::Review => "review",
            Status::None => "none",
        }
    }
}

/// 管理员对一个区间的决定。
pub(crate) enum Decision {
    Confirm,
    Correct(Uuid),
    Reject,
    Reset,
}

/// 进程内的演唱识别状态。
pub(crate) struct Songbook {
    worker_enabled: bool,
    /// 进程内互斥：worker 与同步重算不并发处理同一批行。
    pub(crate) gate: tokio::sync::Mutex<()>,
    /// 曲库索引缓存；`library_revision` 变化时整体重建。
    library: tokio::sync::RwLock<Option<Arc<LibraryIndex>>>,
    /// 启用中的歌词来源（可注入）。临界区极短且不含 await，用标准库锁即可。
    providers: std::sync::RwLock<Vec<Arc<dyn LyricProvider>>>,
}

impl Songbook {
    pub(crate) fn new(worker_enabled: bool, providers: Vec<Arc<dyn LyricProvider>>) -> Self {
        Self {
            worker_enabled,
            gate: tokio::sync::Mutex::new(()),
            library: tokio::sync::RwLock::new(None),
            providers: std::sync::RwLock::new(providers),
        }
    }

    pub(crate) fn worker_enabled(&self) -> bool {
        self.worker_enabled
    }
}

impl Archive {
    pub(crate) fn songbook_enabled(&self) -> bool {
        self.songbook.worker_enabled()
    }

    /// 同步重算（rescan）与 worker 共用的进程内互斥。
    pub(crate) fn songbook_gate(&self) -> &tokio::sync::Mutex<()> {
        &self.songbook.gate
    }
}

/// 装载某时间窗内的字幕，同一时间同一文本去重，正文超长时截断。
///
/// 版本优先级：歌曲版本声明的输入字幕版本（须同场次且未撤回）→ 场次默认字幕版本 → 任意字幕。
/// 返回 `(分段, 实际使用的版本)`。
pub(crate) async fn subtitle_window(
    db: &impl GenericClient,
    source: &Source,
    default_run: Option<Uuid>,
    from_ms: i64,
    to_ms: i64,
) -> Result<(Vec<Segment>, Option<Uuid>), ApiError> {
    let preferred = match source.input_subtitle_run {
        Some(run) => db
            .query_opt(
                "SELECT 1 FROM ll_recognition_runs
                 WHERE id=$1 AND session_id=$2 AND kind='subtitle' AND NOT withdrawn",
                &[&run, &source.session_id],
            )
            .await?
            .map(|_| run),
        None => None,
    }
    .or(default_run);
    let rows = db
        .query(
            "SELECT x.start_ms,x.end_ms,x.text FROM ll_subtitles x
             JOIN ll_subtitle_batches b ON b.batch_id=x.batch_id
             WHERE x.session_id=$1 AND x.end_ms>$2 AND x.start_ms<$3
               AND ($4::uuid IS NULL OR b.run_id=$4)
             ORDER BY x.start_ms,x.end_ms,x.batch_id,x.seq",
            &[&source.session_id, &from_ms, &to_ms, &preferred],
        )
        .await?;
    let mut segments: Vec<Segment> = Vec::with_capacity(rows.len());
    let mut chars = 0usize;
    let mut last: Option<(i64, i64, String)> = None;
    for row in &rows {
        let key = (
            row.get::<_, i64>(0),
            row.get::<_, i64>(1),
            row.get::<_, String>(2),
        );
        if last.as_ref() == Some(&key) {
            continue;
        }
        chars += key.2.chars().count();
        if chars > MAX_SUBTITLE_CHARS {
            break;
        }
        last = Some(key.clone());
        segments.push(Segment {
            start_ms: key.0,
            end_ms: key.1,
            text: key.2,
        });
    }
    Ok((segments, preferred))
}

/// 按 song_id 读取源行（不限于被选用的版本）。
pub(crate) async fn load_sources(
    db: &impl GenericClient,
    ids: &[Uuid],
) -> Result<Vec<Source>, ApiError> {
    if ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(db
        .query(
            &format!(
                "SELECT {SOURCE_COLUMNS} FROM ll_songs s
                 JOIN ll_recognition_runs r ON r.id=s.run_id
                 WHERE s.song_id=ANY($1) ORDER BY s.start_ms,s.song_id"
            ),
            &[&ids],
        )
        .await?
        .iter()
        .map(Source::from_row)
        .collect())
}

/// 曲库版本号。
pub(crate) async fn revision(db: &impl GenericClient) -> Result<i64, ApiError> {
    Ok(db
        .query_one(
            "SELECT library_revision FROM ll_songbook_meta WHERE key=$1",
            &[&REVISION_KEY],
        )
        .await?
        .get(0))
}

/// 曲库版本 +1。调用方在写事务里执行。
pub(crate) async fn bump_revision(tx: &Transaction<'_>) -> Result<i64, ApiError> {
    Ok(tx
        .query_one(
            "UPDATE ll_songbook_meta SET library_revision=library_revision+1
             WHERE key=$1 RETURNING library_revision",
            &[&REVISION_KEY],
        )
        .await?
        .get(0))
}

/// 启用中的曲库歌曲（建索引用）。
pub(crate) async fn load_library(db: &impl GenericClient) -> Result<Vec<LibrarySong>, ApiError> {
    Ok(db
        .query(
            "SELECT id,title,artist,aliases,language,lyrics FROM ll_library_songs
             WHERE NOT disabled ORDER BY normalized_title,normalized_artist,id",
            &[],
        )
        .await?
        .iter()
        .map(|row| LibrarySong {
            id: row.get(0),
            title: row.get(1),
            artist: row.get(2),
            aliases: row.get(3),
            language: row.get(4),
            lyrics: row.get(5),
        })
        .collect())
}

/// 识别结果 → 入库行。`score` 保留三位小数，`candidates` 最多 5 个。
fn matched(song_id: Uuid, outcome: songbook_match::Outcome, subtitle_run: Option<Uuid>) -> Matched {
    let library_song_id = match outcome.status {
        Status::None => None,
        _ => outcome.candidates.first().map(|c| c.id),
    };
    let candidates = Value::Array(
        outcome
            .candidates
            .iter()
            .map(|c| {
                json!({
                    "library_song_id": c.id,
                    "title": c.title,
                    "artist": c.artist,
                    "score": songbook_match::round3(c.score),
                })
            })
            .collect(),
    );
    let e = &outcome.evidence;
    let evidence = json!({
        "asr_chars": e.asr_chars,
        "lines_hit": e.lines_hit,
        "lines_total": e.lines_total,
        "block_lines": e.block_lines,
        "hit_chars": e.hit_chars,
        "line_recall": songbook_match::round3(e.line_recall),
        "precision": songbook_match::round3(e.precision),
        "asr_support": songbook_match::round3(e.asr_support),
        "announced": e.announced,
        "subtitle_run_id": subtitle_run,
    });
    Matched {
        song_id,
        status: outcome.status,
        score: outcome.score,
        library_song_id,
        candidates,
        evidence,
    }
}

/// 写回识别结果。人工决定（confirmed / rejected）永不被自动结果覆盖。
pub(crate) async fn store_matches(
    db: &impl GenericClient,
    revision: i64,
    results: &[Matched],
) -> Result<(), ApiError> {
    let mut auto_ids: Vec<Uuid> = Vec::new();
    for m in results {
        db.execute(
            "INSERT INTO ll_song_matches(song_id,library_song_id,status,score,candidates,evidence,library_revision,matched_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,now())
             ON CONFLICT (song_id) DO UPDATE
                SET library_song_id=excluded.library_song_id,status=excluded.status,score=excluded.score,
                    candidates=excluded.candidates,evidence=excluded.evidence,
                    library_revision=excluded.library_revision,matched_at=now()
             WHERE ll_song_matches.status NOT IN ('confirmed','rejected')",
            &[
                &m.song_id,
                &m.library_song_id,
                &(m.status.as_str()),
                &m.score,
                &m.candidates,
                &m.evidence,
                &revision,
            ],
        )
        .await?;
        if m.status == Status::Auto && m.library_song_id.is_some() {
            auto_ids.push(m.song_id);
        }
    }
    if !auto_ids.is_empty() {
        crate::repertoire::sync_recognized_song_ids(db, &auto_ids).await?;
    }
    Ok(())
}

/// 把决定写到全部受影响的源行上（已有的行只改决定相关列）。
async fn apply_decision(
    tx: &Transaction<'_>,
    affected: &[Uuid],
    library_song_id: Option<Uuid>,
    status: &str,
    actor: Uuid,
    revision: i64,
) -> Result<(), ApiError> {
    tx.execute(
        "INSERT INTO ll_song_matches(song_id,library_song_id,status,score,candidates,evidence,library_revision,decided_by,decided_at)
         SELECT u,$2,$3,0,'[]','{}',$4,$5,now() FROM unnest($1::uuid[]) u
         ON CONFLICT (song_id) DO UPDATE
            SET library_song_id=$2,status=$3,library_revision=$4,decided_by=$5,decided_at=now()",
        &[&affected, &library_song_id, &status, &revision, &actor],
    )
    .await?;
    if status == "confirmed" && library_song_id.is_some() {
        crate::repertoire::sync_recognized_song_ids(tx, affected).await?;
    }
    Ok(())
}

impl Archive {
    /// 启动演唱识别 worker（`LIVELOOM_SONGBOOK_WORKER=off` 时不启动）。
    pub(crate) fn start_songbook_worker(self: &Arc<Self>) {
        if !self.songbook.worker_enabled() {
            eprintln!("songbook worker disabled");
            return;
        }
        let archive = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                let Some(state) = archive.upgrade() else {
                    return;
                };
                let busy = state.songbook_round().await;
                drop(state);
                tokio::time::sleep(if busy { BUSY_DELAY } else { IDLE_DELAY }).await;
            }
        });
    }

    /// 一轮：有同步重算在跑时跳过，避免本进程并发重复处理。
    async fn songbook_round(&self) -> bool {
        let Ok(_guard) = self.songbook.gate.try_lock() else {
            return false;
        };
        let db = match self.connect().await {
            Ok(db) => db,
            Err(error) => {
                eprintln!("songbook worker: {}", error.1);
                return false;
            }
        };
        match self.process_pending(&*db).await {
            Ok(count) => count > 0,
            Err(error) => {
                eprintln!("songbook worker round failed: {}", error.1);
                false
            }
        }
    }

    /// 取一批待处理 / 过期的源行并识别。返回处理的行数。
    pub(crate) async fn process_pending(&self, db: &impl GenericClient) -> Result<usize, ApiError> {
        let revision = revision(db).await?;
        let sources: Vec<Source> = db
            .query(
                &format!(
                    "{} SELECT {SOURCE_COLUMNS_CTE} FROM sources s
                     LEFT JOIN ll_song_matches m ON m.song_id=s.song_id
                     WHERE m.song_id IS NULL
                        OR (m.library_revision<$1 AND m.status IN ('auto','review','none'))
                        -- 字幕晚于歌曲上传：没字幕时得到的 none / review 要在字幕到达后重算。
                        OR (m.status IN ('none','review') AND EXISTS (
                             SELECT 1 FROM ll_subtitle_batches b
                             WHERE b.session_id=s.session_id
                               AND b.received_at > m.matched_at - interval '5 seconds'))
                     ORDER BY s.session_id,s.start_ms,s.song_id LIMIT $2",
                    sources_cte(),
                ),
                &[&revision, &(WORKER_BATCH as i64)],
            )
            .await?
            .iter()
            .map(Source::from_row)
            .collect();
        if sources.is_empty() {
            return Ok(0);
        }
        self.rematch(db, &sources).await?;
        Ok(sources.len())
    }

    /// 曲库索引：版本号与缓存一致时直接复用，否则重建。
    pub(crate) async fn library(
        &self,
        db: &impl GenericClient,
    ) -> Result<(Arc<LibraryIndex>, i64), ApiError> {
        let revision = revision(db).await?;
        let cached = self.songbook.library.read().await.clone();
        if let Some(index) = cached {
            if index.revision == revision {
                return Ok((index, revision));
            }
        }
        let songs = load_library(db).await?;
        let index =
            tokio::task::spawn_blocking(move || Arc::new(LibraryIndex::prepare(revision, songs)))
                .await
                .map_err(|error| {
                    eprintln!("songbook index build panicked: {error}");
                    ApiError::unavailable()
                })?;
        *self.songbook.library.write().await = Some(index.clone());
        Ok((index, revision))
    }

    /// 替换歌词来源（测试注入假实现 / 嵌入方自定义）。
    pub fn set_lyric_providers(&self, providers: Vec<Arc<dyn LyricProvider>>) {
        *self.songbook.providers.write().expect("providers lock") = providers;
    }

    pub(crate) fn lyric_provider(&self, name: &str) -> Option<Arc<dyn LyricProvider>> {
        self.songbook
            .providers
            .read()
            .expect("providers lock")
            .iter()
            .find(|p| p.name() == name)
            .cloned()
    }

    /// 同步识别一组源行并写回（不覆盖人工决定）。
    pub(crate) async fn rematch(
        &self,
        db: &impl GenericClient,
        sources: &[Source],
    ) -> Result<(), ApiError> {
        if sources.is_empty() {
            return Ok(());
        }
        let (library, revision) = self.library(db).await?;
        let results = Self::match_sources(db, &library, sources).await?;
        store_matches(db, revision, &results).await
    }

    /// 装载字幕并在阻塞线程里跑匹配算法。
    pub(crate) async fn match_sources(
        db: &impl GenericClient,
        library: &Arc<LibraryIndex>,
        sources: &[Source],
    ) -> Result<Vec<Matched>, ApiError> {
        let mut sessions: Vec<Uuid> = Vec::new();
        for source in sources {
            if !sessions.contains(&source.session_id) {
                sessions.push(source.session_id);
            }
        }
        let defaults = crate::recognition::default_subtitle_runs(db, &sessions).await?;
        let mut inputs = Vec::with_capacity(sources.len());
        for source in sources {
            let (segments, subtitle_run) = subtitle_window(
                db,
                source,
                defaults.get(&source.session_id).copied(),
                source.start_ms.saturating_sub(ANNOUNCE_WINDOW_MS),
                source.end_ms.saturating_add(SCORE_PAD_MS),
            )
            .await?;
            inputs.push((source.clone(), segments, subtitle_run));
        }
        let library = library.clone();
        tokio::task::spawn_blocking(move || {
            inputs
                .into_iter()
                .map(|(source, segments, subtitle_run)| {
                    let outcome = songbook_match::identify(
                        &library,
                        &Query {
                            start_ms: source.start_ms,
                            end_ms: source.end_ms,
                            singing_ms: source.singing_ms,
                            title_guess: source.title_guess.as_deref(),
                            subtitles: &segments,
                        },
                    );
                    matched(source.song_id, outcome, subtitle_run)
                })
                .collect()
        })
        .await
        .map_err(|error| {
            eprintln!("songbook matching panicked: {error}");
            ApiError::unavailable()
        })
    }

    /// 把管理员对一个源行的决定应用到它所在的合并区间（全部源行）。
    ///
    /// 调用方负责写审计日志与提交事务。返回受影响的源行。
    pub(crate) async fn decide_song_match(
        &self,
        tx: &Transaction<'_>,
        actor: Uuid,
        song_id: Uuid,
        decision: Decision,
    ) -> Result<Vec<Uuid>, ApiError> {
        let session = tx
            .query_opt(
                "SELECT session_id FROM ll_songs WHERE song_id=$1",
                &[&song_id],
            )
            .await?
            .ok_or_else(|| ApiError::not_found("unknown song"))?
            .get::<_, Uuid>(0);
        let groups = crate::songs::consensus(tx, session, None).await?;
        // 不在被选用版本里的行（比如版本刚被撤回）只影响它自己。
        let affected = groups
            .iter()
            .find(|group| group.song_ids.contains(&song_id))
            .map(|group| group.song_ids.clone())
            .unwrap_or_else(|| vec![song_id]);
        let _guard = self.songbook.gate.lock().await;
        let revision = revision(tx).await?;
        match decision {
            Decision::Reset => {
                // 清除人工决定，立即重新识别。
                tx.execute(
                    "DELETE FROM ll_song_matches WHERE song_id=ANY($1)",
                    &[&affected],
                )
                .await?;
                let sources = load_sources(tx, &affected).await?;
                self.rematch(tx, &sources).await?;
            }
            Decision::Confirm => {
                // 没有结果或已过期的行先同步识别，保证「最佳候选」是最新的。
                let sources = load_sources(tx, &affected).await?;
                let mut stale: Vec<Source> = Vec::new();
                for source in sources {
                    let row = tx
                        .query_opt(
                            "SELECT library_revision,status FROM ll_song_matches WHERE song_id=$1",
                            &[&source.song_id],
                        )
                        .await?;
                    let fresh = row.is_some_and(|row| {
                        matches!(row.get::<_, String>(1).as_str(), "confirmed" | "rejected")
                            || row.get::<_, i64>(0) >= revision
                    });
                    if !fresh {
                        stale.push(source);
                    }
                }
                self.rematch(tx, &stale).await?;
                let candidate = tx
                    .query_opt(
                        "SELECT coalesce((candidates->0->>'library_song_id')::uuid,library_song_id)
                         FROM ll_song_matches WHERE song_id=$1",
                        &[&song_id],
                    )
                    .await?
                    .and_then(|row| row.get::<_, Option<Uuid>>(0))
                    .ok_or_else(|| ApiError::conflict("no candidate to confirm"))?;
                // 候选可能已被删除：库里不再有这首歌就没有可确认的。
                if tx
                    .query_opt("SELECT 1 FROM ll_library_songs WHERE id=$1", &[&candidate])
                    .await?
                    .is_none()
                {
                    return Err(ApiError::conflict("no candidate to confirm"));
                }
                apply_decision(tx, &affected, Some(candidate), "confirmed", actor, revision)
                    .await?;
            }
            Decision::Correct(library_song_id) => {
                let exists = tx
                    .query_opt(
                        "SELECT 1 FROM ll_library_songs WHERE id=$1 AND NOT disabled",
                        &[&library_song_id],
                    )
                    .await?
                    .is_some();
                if !exists {
                    return Err(ApiError::not_found("unknown song"));
                }
                apply_decision(
                    tx,
                    &affected,
                    Some(library_song_id),
                    "confirmed",
                    actor,
                    revision,
                )
                .await?;
            }
            Decision::Reject => {
                apply_decision(tx, &affected, None, "rejected", actor, revision).await?;
            }
        }
        Ok(affected)
    }
}
