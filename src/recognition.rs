//! A run belongs to one device and one session. IDs supplied by a client are scoped to that pair.
use crate::{auth, subtitles::bounded_text, ApiError, Archive};
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Extension, Json,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio_postgres::{GenericClient, Transaction};
use uuid::Uuid;

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Metadata {
    run_id: Uuid,
    model: String,
    model_version: String,
    recorder_version: String,
    pipeline_version: String,
    config_digest: String,
    #[serde(default)]
    revision: u32,
    #[serde(default)]
    input_subtitle_run_id: Option<Uuid>,
}

pub(crate) async fn register(
    tx: &Transaction<'_>,
    session: Uuid,
    node: Uuid,
    kind: &str,
    body: &Value,
) -> Result<Uuid, ApiError> {
    let (key, meta) = if let Some(value) = body.get("recognition") {
        let m: Metadata = serde_json::from_value(value.clone())
            .map_err(|_| ApiError::invalid("invalid recognition metadata"))?;
        for text in [
            &m.model,
            &m.model_version,
            &m.recorder_version,
            &m.pipeline_version,
            &m.config_digest,
        ] {
            if !bounded_text(text, 160)
                || text.contains(['/', '\\'])
                || text.chars().any(char::is_control)
            {
                return Err(ApiError::invalid("invalid public model information"));
            }
        }
        if kind != "analysis" && m.input_subtitle_run_id.is_some() {
            return Err(ApiError::invalid("invalid input run"));
        }
        (m.run_id.to_string(), serde_json::to_value(m)?)
    } else {
        let (key, name) = match kind {
            "analysis" => {
                let name = body["model"].as_str().unwrap_or_default();
                (
                    format!(
                        "legacy:{}:{name}",
                        body["provider"].as_str().unwrap_or_default()
                    ),
                    name,
                )
            }
            "song" => ("legacy".into(), "旧版演唱检测"),
            _ => ("legacy".into(), "旧版字幕"),
        };
        (key, json!({"legacy":true,"model":name}))
    };
    // All producers already hold the session advisory lock.
    let existing = tx
        .query_opt(
            "SELECT id,meta,withdrawn FROM ll_recognition_runs
             WHERE session_id=$1 AND node_id=$2 AND kind=$3 AND client_key=$4",
            &[&session, &node, &kind, &key],
        )
        .await?;
    let run = if let Some(row) = existing {
        if row.get::<_, bool>(2) {
            return Err(ApiError::gone("source withdrawn"));
        }
        if row.get::<_, Value>(1) != meta {
            return Err(ApiError::conflict("inconsistent model revision"));
        }
        row.get::<_, Uuid>(0)
    } else {
        tx.query_one(
            "INSERT INTO ll_recognition_runs(session_id,node_id,kind,client_key,meta,contributor_id,owner_id)
             SELECT $1,n.id,$3,$4,$5,coalesce(a.contributor_id,n.contributor_id),n.account_id
             FROM ll_nodes n LEFT JOIN ll_accounts a ON a.id=n.account_id WHERE n.id=$2 RETURNING id",
            &[&session, &node, &kind, &key, &meta],
        )
        .await?
        .get(0)
    };
    if let Some(coverage) = body.get("coverage") {
        let a = coverage["start_ms"]
            .as_i64()
            .ok_or(ApiError::invalid("invalid coverage"))?;
        let b = coverage["end_ms"]
            .as_i64()
            .ok_or(ApiError::invalid("invalid coverage"))?;
        if kind != "subtitle"
            || a < body["live_start_ms"].as_i64().unwrap_or_default()
            || b <= a
            || b.saturating_sub(a) > 3_600_000
            || !danmaku_kit::timeline::is_valid_unix_millis(b)
            || a < body["window_start_ms"].as_i64().unwrap_or_default()
            || b > body["window_end_ms"].as_i64().unwrap_or_default()
        {
            return Err(ApiError::invalid("invalid coverage interval"));
        }
        tx.execute(
            "INSERT INTO ll_run_coverage VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            &[&run, &a, &b],
        )
        .await?;
    }
    Ok(run)
}

#[derive(Serialize)]
pub(crate) struct Source {
    pub run_id: Uuid,
    pub kind: String,
    pub contributor_id: Uuid,
    pub model: String,
    pub model_version: Option<String>,
    pub recorder_version: Option<String>,
    pub revision: i64,
    pub start_ms: i64,
    pub end_ms: i64,
    pub coverage_ms: Option<i64>,
    pub gaps: Option<i64>,
    pub count: i64,
    pub pinned: bool,
    pub input_run_id: Option<Uuid>,
    pub own: bool,
    pub intervals: Option<Vec<Value>>,
    #[serde(skip)]
    owner: Option<Uuid>,
    #[serde(skip)]
    node: Option<Uuid>,
}

/// 一个场次里各版本的覆盖范围：字幕 / 分析报告 / 演唱区间三路合并。
/// `{sessions}` 是场次过滤条件，三处相同。
const MATERIAL: &str = "material AS (
          SELECT run_id,min(window_start_ms) AS a,max(window_end_ms) AS b,count(*) AS n FROM ll_subtitle_batches WHERE {sessions} GROUP BY run_id
          UNION ALL SELECT run_id,min(window_start_ms),max(window_end_ms),count(*) FROM ll_analysis_reports WHERE {sessions} GROUP BY run_id
          UNION ALL SELECT run_id,min(start_ms),max(end_ms),count(*) FROM ll_songs WHERE {sessions} GROUP BY run_id
        )";

/// 版本列表的公共 JOIN：覆盖范围、场次（取时长）、被引用的输入字幕版本、覆盖区间统计。
const RUN_JOINS: &str = "FROM ll_recognition_runs r JOIN material m ON m.run_id=r.id
        JOIN ll_sessions s ON r.session_id=s.session_id
        LEFT JOIN ll_recognition_runs i ON i.session_id=r.session_id AND i.kind='subtitle'
          AND i.node_id=r.node_id AND i.client_key=r.meta->>'input_subtitle_run_id'
        LEFT JOIN LATERAL (
          SELECT sum(upper(span)-lower(span))::bigint AS duration,nullif(count(*),0)-1 AS gaps
          FROM unnest((SELECT range_agg(int8range(start_ms,end_ms,'[)')) FROM ll_run_coverage WHERE run_id=r.id)) AS span
        ) c ON true";

/// 版本排序依据：覆盖接近整场（5% 以内）、间隙少、覆盖长、跨度大、模型偏好、创建时间、id。
/// `{partition}` 是窗口函数的分区键：单场次按 kind，跨场次批量查询要带上 session_id。
const RUN_ORDER: &str = "CASE WHEN max(c.duration) OVER (PARTITION BY {partition}) - c.duration
          <= greatest(s.observed_until_ms-s.live_start_ms,0) * 0.05 THEN 0 ELSE 1 END,
        c.gaps,c.duration DESC NULLS LAST,m.b-m.a DESC,
        (r.meta->>'model' LIKE 'Zipformer Small%') DESC,r.created_at,r.id";

/// 被引用的输入字幕版本已撤回时，派生版本也不可见。
const INPUT_VISIBLE: &str = "(r.meta->>'input_subtitle_run_id' IS NULL OR i.withdrawn=false)";

pub(crate) async fn list(db: &impl GenericClient, id: Uuid) -> Result<Vec<Source>, ApiError> {
    let sql = format!(
        "WITH {} SELECT r.id,r.kind,r.contributor_id,r.meta->>'model',r.meta->>'model_version',r.meta->>'recorder_version',
          coalesce((r.meta->>'revision')::bigint,0),m.a,m.b,c.duration,c.gaps,m.n,r.pinned,i.id,r.owner_id,r.node_id
        {RUN_JOINS}
        WHERE r.session_id=$1 AND NOT r.withdrawn AND s.withdrawn_at_ms IS NULL AND NOT s.merge_empty
          AND {INPUT_VISIBLE}
        ORDER BY r.kind,r.pinned DESC,{}",
        MATERIAL.replace("{sessions}", "session_id=$1"),
        RUN_ORDER.replace("{partition}", "r.kind")
    );
    let rows = db.query(&sql, &[&id]).await?;
    Ok(rows
        .into_iter()
        .map(|r| Source {
            run_id: r.get(0),
            kind: r.get(1),
            contributor_id: r.get(2),
            model: r.get(3),
            model_version: r.get(4),
            recorder_version: r.get(5),
            revision: r.get(6),
            start_ms: r.get(7),
            end_ms: r.get(8),
            coverage_ms: r.get(9),
            gaps: r.get(10),
            count: r.get(11),
            pinned: r.get(12),
            input_run_id: r.get(13),
            own: false,
            intervals: None,
            owner: r.get(14),
            node: r.get(15),
        })
        .collect())
}

/// 每个场次的默认字幕版本：与 [`list`] 同一排序下的第一个字幕版本（不按公开可见性过滤，
/// 后台识别对已撤回场次同样要跑）。
pub(crate) async fn default_subtitle_runs(
    db: &impl GenericClient,
    sessions: &[Uuid],
) -> Result<std::collections::HashMap<Uuid, Uuid>, ApiError> {
    if sessions.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    let sql = format!(
        "WITH {} SELECT DISTINCT ON (r.session_id) r.session_id,r.id {RUN_JOINS}
        WHERE r.kind='subtitle' AND r.session_id=ANY($1::uuid[]) AND NOT r.withdrawn AND {INPUT_VISIBLE}
        ORDER BY r.session_id,r.pinned DESC,{}",
        MATERIAL.replace("{sessions}", "session_id=ANY($1::uuid[])"),
        RUN_ORDER.replace("{partition}", "r.session_id,r.kind")
    );
    Ok(db
        .query(&sql, &[&sessions])
        .await?
        .into_iter()
        .map(|row| (row.get(0), row.get(1)))
        .collect())
}

#[derive(Deserialize, Default)]
pub(crate) struct Selection {
    pub q: Option<String>,
    pub run_id: Option<Uuid>,
    pub subtitle_run_id: Option<Uuid>,
    pub from_ms: Option<i64>,
    pub to_ms: Option<i64>,
}
impl Selection {
    pub async fn select(
        &self,
        state: &Archive,
        headers: &HeaderMap,
        id: Uuid,
        kind: &str,
    ) -> Result<Option<Uuid>, ApiError> {
        if (self.run_id.is_some() || self.subtitle_run_id.is_some())
            && auth::current(state, headers).await?.is_none()
        {
            return Err(ApiError::unauthorized());
        }
        if matches!((self.from_ms,self.to_ms),(Some(a),Some(b)) if a>=b) {
            return Err(ApiError::invalid("invalid time range"));
        }
        let runs = list(&*state.connect().await?, id).await?;
        let subtitle = if let Some(sub) = self.subtitle_run_id {
            Some(
                runs.iter()
                    .find(|r| r.kind == "subtitle" && r.run_id == sub)
                    .ok_or(ApiError::not_found("unknown subtitle version"))?,
            )
        } else {
            runs.iter().find(|r| r.kind == "subtitle")
        };
        let chosen = runs.iter().find(|r| {
            r.kind == kind
                && self.run_id.is_none_or(|requested| requested == r.run_id)
                && (kind != "analysis"
                    || subtitle.is_none_or(|s| match r.input_run_id {
                        Some(input) => input == s.run_id,
                        None => r.node == s.node,
                    }))
        });
        if self.run_id.is_some() && chosen.is_none() {
            return Err(ApiError::not_found("unknown or incompatible version"));
        }
        Ok(chosen.map(|r| r.run_id))
    }
}

pub(crate) async fn sources(
    State(state): State<Arc<Archive>>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let user = auth::current(&state, &headers).await?;
    let db = state.connect().await?;
    if db.query_opt("SELECT 1 FROM ll_sessions WHERE session_id=$1 AND NOT merge_empty AND withdrawn_at_ms IS NULL",&[&id]).await?.is_none(){
        return Err(ApiError::not_found("unknown session"));
    }
    let Some(account) = user else {
        return Ok(Json(json!({"runs":[],"can_choose":false})));
    };
    let mut runs = list(&*db, id).await?;
    let recommended = runs.iter().find(|r| r.kind == "subtitle").map(|r| r.run_id);
    let rankings = db.query(
        "WITH votes AS (
            SELECT run_a,run_b,start_ms,account_id,choice FROM ll_source_votes v
            JOIN ll_recognition_runs a ON a.id=v.run_a JOIN ll_recognition_runs b ON b.id=v.run_b
            WHERE a.session_id=$1 AND b.session_id=$1 AND NOT a.withdrawn AND NOT b.withdrawn
              AND choice IN ('a','b','tie')
         ), sides AS (
            SELECT run_a AS run,start_ms,account_id,choice='a' AS won,choice='tie' AS tied FROM votes
            UNION ALL SELECT run_b,start_ms,account_id,choice='b',choice='tie' FROM votes
         )
         SELECT run,count(DISTINCT start_ms),count(DISTINCT account_id),count(*) FILTER(WHERE won),
           count(*) FILTER(WHERE NOT tied) FROM sides GROUP BY run",
         &[&id]).await?;
    let mut ratings = Vec::new();
    for row in rankings {
        let windows = row.get::<_, i64>(1);
        let reviewers = row.get::<_, i64>(2);
        let wins = row.get::<_, i64>(3);
        let total = row.get::<_, i64>(4);
        if windows >= 20 && reviewers >= 5 && total > 0 {
            ratings.push(
                json!({"run_id":row.get::<_,Uuid>(0),"windows":windows,"reviewers":reviewers,
                "preferences":wins,"decisive":total}),
            );
        }
    }
    for r in &mut runs {
        r.own = r.owner == Some(account.id);
        if r.kind == "song" {
            let groups = crate::songs::consensus(&*db, id, Some(r.run_id)).await?;
            r.intervals = Some(crate::songs::with_identification(&*db, &groups).await?);
        }
    }
    Ok(Json(
        json!({"runs":runs,"ratings":ratings,"recommended":recommended,"can_choose":true,"viewer":account.id,
        "moderator":account.role=="admin"||account.role=="super_admin"}),
    ))
}

#[derive(Deserialize)]
pub(crate) struct Action {
    action: String,
    reason: String,
}

pub(crate) async fn moderate(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<auth::Account>,
    Path((session, id)): Path<(Uuid, Uuid)>,
    Json(body): Json<Action>,
) -> Result<Json<Value>, ApiError> {
    if !bounded_text(&body.reason, 512) {
        return Err(ApiError::invalid("reason required"));
    }
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    crate::session_lock(&tx, &session).await?;
    let row=tx.query_opt("SELECT kind,owner_id FROM ll_recognition_runs WHERE session_id=$1 AND id=$2 AND NOT withdrawn",&[&session,&id]).await?.ok_or(ApiError::not_found("version"))?;
    if actor.role == "contributor"
        && (body.action != "withdraw" || row.get::<_, Option<Uuid>>(1) != Some(actor.id))
    {
        return Err(ApiError::forbidden());
    }
    match body.action.as_str() {
        "pin" | "unpin" => {
            if body.action == "pin" {
                tx.execute("UPDATE ll_recognition_runs SET pinned=false WHERE session_id=$1 AND kind=$2 AND pinned",&[&session,&row.get::<_,String>(0)]).await?;
            }
            tx.execute(
                "UPDATE ll_recognition_runs SET pinned=$2 WHERE id=$1",
                &[&id, &(body.action == "pin")],
            )
            .await?;
        }
        "withdraw" => {
            tx.execute(
                "UPDATE ll_recognition_runs SET withdrawn=true,pinned=false WHERE id=$1",
                &[&id],
            )
            .await?;
        }
        _ => return Err(ApiError::invalid("unknown source action")),
    }
    tx.execute(
        "INSERT INTO ll_source_actions(run_id,actor_id,action,reason) VALUES ($1,$2,$3,$4)",
        &[&id, &actor.id, &body.action, &body.reason],
    )
    .await?;
    tx.commit().await?;
    Ok(Json(json!({"ok":true})))
}

#[derive(Deserialize)]
pub(crate) struct Vote {
    first: Uuid,
    second: Uuid,
    start_ms: i64,
    choice: String,
}

pub(crate) async fn vote(
    State(state): State<Arc<Archive>>,
    Extension(actor): Extension<auth::Account>,
    Path(session): Path<Uuid>,
    Json(v): Json<Vote>,
) -> Result<Json<Value>, ApiError> {
    let mut db = state.connect().await?;
    let tx = db.transaction().await?;
    crate::session_lock(&tx, &session).await?;
    if v.first == v.second
        || !matches!(v.choice.as_str(), "a" | "b" | "tie" | "unclear" | "timing")
        || !danmaku_kit::timeline::is_valid_unix_millis(v.start_ms)
        || v.start_ms % 30_000 != 0
    {
        return Err(ApiError::invalid("invalid comparison"));
    }
    let (a, b, choice) = if v.first < v.second {
        (v.first, v.second, v.choice.as_str())
    } else {
        (
            v.second,
            v.first,
            match v.choice.as_str() {
                "a" => "b",
                "b" => "a",
                other => other,
            },
        )
    };
    let runs = list(&tx, session).await?;
    for id in [a, b] {
        let run = runs
            .iter()
            .find(|r| r.run_id == id && r.kind == "subtitle")
            .ok_or(ApiError::not_found("version"))?;
        if run.owner == Some(actor.id) {
            return Err(ApiError::forbidden());
        }
    }
    if tx.query_opt("SELECT 1 FROM ll_source_votes WHERE account_id=$1 AND updated_at>now()-interval '1 minute'
        AND (run_a,run_b,start_ms)<>($2,$3,$4) OFFSET 19 LIMIT 1",
        &[&actor.id,&a,&b,&v.start_ms]).await?.is_some(){
        return Err(ApiError(axum::http::StatusCode::TOO_MANY_REQUESTS,"vote rate exceeded".into()));
    }
    let end = v.start_ms + 30_000;
    let common = tx.query_opt("SELECT 1 FROM ll_subtitles x JOIN ll_subtitle_batches xb ON xb.batch_id=x.batch_id
        JOIN ll_subtitles y ON y.session_id=x.session_id AND y.end_ms>x.start_ms AND y.start_ms<x.end_ms
        JOIN ll_subtitle_batches yb ON yb.batch_id=y.batch_id
        WHERE xb.run_id=$1 AND yb.run_id=$2 AND x.start_ms<$4 AND x.end_ms>$3
          AND y.start_ms<$4 AND y.end_ms>$3 LIMIT 1",&[&a,&b,&v.start_ms,&end]).await?;
    if common.is_none() {
        return Err(ApiError::invalid("no shared caption window"));
    }
    tx.execute(
        "INSERT INTO ll_source_votes(account_id,run_a,run_b,start_ms,choice)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT(account_id,run_a,run_b,start_ms)
        DO UPDATE SET choice=excluded.choice,updated_at=now()",
        &[&actor.id, &a, &b, &v.start_ms, &choice],
    )
    .await?;
    let stats = tx.query_one("SELECT count(DISTINCT start_ms),count(DISTINCT account_id),count(*) FILTER(WHERE choice='a'),
        count(*) FILTER(WHERE choice='b') FROM ll_source_votes WHERE run_a=$1 AND run_b=$2 AND choice IN ('a','b','tie')",
        &[&a,&b]).await?;
    tx.commit().await?;
    let windows = stats.get::<_, i64>(0);
    let reviewers = stats.get::<_, i64>(1);
    let mut result = json!({"windows":windows,"reviewers":reviewers});
    if windows >= 20 && reviewers >= 5 {
        let left = stats.get::<_, i64>(2);
        let right = stats.get::<_, i64>(3);
        result["preferences"] = if v.first == a {
            json!([left, right])
        } else {
            json!([right, left])
        };
    }
    Ok(Json(result))
}
