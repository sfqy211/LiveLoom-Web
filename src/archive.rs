use crate::{events, nodes, session_lock, timeline, ApiError, Archive};
use liveloom_contract::{session_id, Batch};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio_postgres::Transaction;
use uuid::Uuid;

/// 这一场是不是存在（含已撤回的）。撤回/恢复用它区分「没这场」和「已经撤过了」。
async fn session_exists(tx: &Transaction<'_>, id: Uuid) -> Result<bool, ApiError> {
    Ok(tx
        .query_opt("SELECT 1 FROM ll_sessions WHERE session_id=$1", &[&id])
        .await?
        .is_some())
}

impl Archive {
    pub(crate) async fn ingest(
        &self,
        batch: Batch,
        credential: nodes::NodeDigest,
    ) -> Result<(Uuid, bool), ApiError> {
        let mut db = self.connect().await?;
        let tx = db.transaction().await?;
        let node_id = nodes::active_node(&tx, credential).await?;
        timeline::validate(&batch)?;
        let id = session_id(&batch.streamer_uid, batch.live_start_ms, 0);
        // 只锁本场次：多房间并发上传时互不阻塞。
        session_lock(&tx, &id).await?;
        let digest = Sha256::digest(serde_json::to_vec(&batch)?).to_vec();
        // 墓碑表是「这一场不许再上传」的唯一判据。软撤回（withdrawn_at_ms）只控制公开可见性，
        // 恢复时要连墓碑一起删；老版本是硬删场次行，那些场次只剩墓碑，所以不能只看 withdrawn_at_ms。
        if tx
            .query_opt("SELECT 1 FROM ll_withdrawals WHERE session_id=$1", &[&id])
            .await?
            .is_some()
        {
            return Err(ApiError::gone("session withdrawn"));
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
        crate::submissions::capture_base(&tx, id).await?;
        Self::apply_batch(&tx, id, &batch).await?;
        if batch.avatar_url.is_some() || batch.guild.is_some() {
            crate::submissions::profile_lock(&tx, &batch.streamer_uid).await?;
            crate::submissions::capture_profile(&tx, &batch.streamer_uid).await?;
        }
        // 主播头像与所属公会写在主播档案上：它们都是「人」的属性，不是某一场的。
        // 两个字段都是三态：
        // - 头像：缺省保留原值；有值覆盖；
        // - 公会：缺省（老节点/查询失败）保留原值；显式 null（查到了但没公会）把
        //   自动归属清回「个人势/其他社团」；有值覆盖自动归属。
        // 自动公会永远不覆盖管理员手动设置过的 org（org_source='manual'），
        // 老数据上 org 非空但没来源时也视为手工设置，避免把历史人工标签冲掉。
        let guild_update = batch.guild.as_ref().map(|value| {
            value
                .as_deref()
                .map(str::trim)
                .filter(|name| !name.is_empty())
        });
        if batch.avatar_url.is_some() || guild_update.is_some() {
            tx.execute(
                "INSERT INTO ll_streamer_profiles (streamer_uid, org, avatar_url, org_source, updated_at_ms)
                 VALUES ($1, $2, $3, CASE WHEN $2::text IS NOT NULL THEN 'auto' END,
                         (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
                 ON CONFLICT (streamer_uid) DO UPDATE
                    SET avatar_url=COALESCE(excluded.avatar_url, ll_streamer_profiles.avatar_url),
                        org=CASE
                            WHEN ll_streamer_profiles.org_source = 'manual'
                              OR (ll_streamer_profiles.org_source IS NULL
                                  AND ll_streamer_profiles.org IS NOT NULL
                                  AND btrim(ll_streamer_profiles.org) <> '')
                            THEN ll_streamer_profiles.org
                            WHEN $4::boolean
                            THEN excluded.org
                            ELSE ll_streamer_profiles.org
                        END,
                        org_source=CASE
                            WHEN ll_streamer_profiles.org_source = 'manual'
                              OR (ll_streamer_profiles.org_source IS NULL
                                  AND ll_streamer_profiles.org IS NOT NULL
                                  AND btrim(ll_streamer_profiles.org) <> '')
                            THEN ll_streamer_profiles.org_source
                            WHEN $4::boolean AND excluded.org IS NOT NULL THEN 'auto'
                            WHEN $4::boolean THEN NULL
                            ELSE ll_streamer_profiles.org_source
                        END,
                        updated_at_ms=excluded.updated_at_ms",
                &[
                    &batch.streamer_uid,
                    &guild_update.flatten(),
                    &batch.avatar_url,
                    &guild_update.is_some(),
                ],
            )
            .await?;
        }

        tx.execute(
            "INSERT INTO ll_batches (batch_id, session_id, digest, node_id) VALUES ($1,$2,$3,$4)",
            &[&batch.batch_id, &id, &digest, &node_id],
        )
        .await?;
        tx.execute(
            "INSERT INTO ll_submissions (batch_id, payload) VALUES ($1,$2)",
            &[&batch.batch_id, &serde_json::to_value(&batch)?],
        )
        .await?;
        let messages: Vec<_> = batch.events.iter().map(|e| e.id.as_str()).collect();
        tx.execute(
            "INSERT INTO ll_event_sources(batch_id,message_id)
            SELECT $1,unnest($2::text[]) ON CONFLICT DO NOTHING",
            &[&batch.batch_id, &messages],
        )
        .await?;
        tx.commit().await?;
        self.cache.changed();
        Ok((id, false))
    }

    /// 正常上传和审核重放共用同一套事件、状态及采样合并规则。
    pub(crate) async fn apply_batch(
        tx: &Transaction<'_>,
        id: Uuid,
        batch: &Batch,
    ) -> Result<(), ApiError> {
        let row = tx
            .query_opt(
                "SELECT room_id, observed_until_ms FROM ll_sessions WHERE session_id=$1 AND NOT merge_empty",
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
            "INSERT INTO ll_sessions (session_id, streamer_uid, room_id, streamer_name, title, cover_url, live_start_ms, observed_until_ms)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
             -- 多节点并发上传时后到的批次可能数值更小，必须取最大值，
             -- 直接覆盖会让归档终点倒退。
             -- 封面只在有值时补写：老节点不带封面，不能让它的空值把新节点写好的封面抹掉。
             ON CONFLICT (session_id) DO UPDATE
                SET merge_empty=false,
                    room_id=CASE WHEN ll_sessions.merge_empty THEN excluded.room_id ELSE ll_sessions.room_id END,
                    streamer_name=CASE WHEN ll_sessions.merge_empty THEN excluded.streamer_name ELSE ll_sessions.streamer_name END,
                    title=CASE WHEN ll_sessions.merge_empty THEN excluded.title ELSE ll_sessions.title END,
                    observed_until_ms=GREATEST(ll_sessions.observed_until_ms, excluded.observed_until_ms),
                    cover_url=COALESCE(ll_sessions.cover_url, excluded.cover_url)",
            &[&id, &batch.streamer_uid, &batch.room_id, &batch.streamer_name, &batch.title, &batch.cover_url, &batch.live_start_ms, &observed_until],
        ).await?;

        // 事件整条存进 jsonb：公开归档就是共享内核的 DanmakuEvent，网页端
        // 与客户端渲染同一个对象。事件类型、归类、发送者与时间单独成列，
        // 供过滤、排序与按用户查询使用。
        let events = batch
            .events
            .iter()
            .map(|event| {
                // payload 必须原样保留整条共享事件；显式 to_value 而不是让
                // json! 宏推断，避免字段被当成引用或省略。
                let payload = serde_json::to_value(event)?;
                Ok(json!({
                    "message_id": event.id,
                    "event_type": event.event_type,
                    "category": events::category_of(&event.event_type),
                    // uid 来自共享内核的 u64，B 站 uid 远小于 i64::MAX。
                    "uid": event.uid as i64,
                    "username": event.username,
                    "event_ts_ms": timeline::event_millis(event.timestamp)?,
                    "payload": payload,
                }))
            })
            .collect::<Result<Vec<_>, ApiError>>()?;
        let events = Value::Array(events);
        let differences = tx
            .query(
                "SELECT e.payload, incoming.payload
                 FROM jsonb_to_recordset($2) AS incoming(message_id text, payload jsonb)
                 JOIN ll_events e ON e.session_id=$1 AND e.message_id=incoming.message_id
                 WHERE e.payload IS DISTINCT FROM incoming.payload",
                &[&id, &events],
            )
            .await?;
        for row in differences {
            if timeline::comparison_payload(row.get(0)) != timeline::comparison_payload(row.get(1))
            {
                return Err(ApiError::conflict("message_id has conflicting content"));
            }
        }
        tx.execute(
            "INSERT INTO ll_events (session_id,message_id,event_type,category,uid,username,event_ts_ms,payload,from_submission)
             SELECT $1, message_id, event_type, category, uid, username, event_ts_ms, payload,true
             FROM jsonb_to_recordset($2)
             AS incoming(message_id text, event_type text, category text, uid bigint, username text, event_ts_ms bigint, payload jsonb)
             ON CONFLICT (session_id,message_id) DO NOTHING",
            &[&id, &events],
        )
        .await?;
        // 场次边界：下播/切断事件带服务端时间，据此确认场次已结束。
        // 注意 `observed_until_ms` 只表示「录到这里」，不等于下播时间。
        let mut ended = false;
        let mut live_end_ms: Option<i64> = None;
        let mut end_source: Option<&str> = None;
        for event in &batch.events {
            let ts = timeline::event_millis(event.timestamp)?;
            match event.event_type.as_str() {
                "preparing" => {
                    ended = true;
                    live_end_ms = Some(ts);
                    end_source = Some("preparing_send_time");
                }
                "liveCutoff" => {
                    ended = true;
                    // 切断之后主播可能重开，保留较晚的那个终点。
                    if live_end_ms.is_none_or(|prev| ts > prev) {
                        live_end_ms = Some(ts);
                        end_source = Some("cutoff");
                    }
                }
                _ => {}
            }
        }
        if ended {
            tx.execute(
                "UPDATE ll_sessions SET ended=true,
                    live_end_ms=COALESCE(GREATEST(live_end_ms, $2), $2),
                    end_source=COALESCE($3, end_source)
                 WHERE session_id=$1",
                &[&id, &live_end_ms, &end_source],
            )
            .await?;
        }

        // 汇总：状态类数据的最终值与房间变更序列。
        let summary = &batch.summary;
        if summary.watched.is_some() || summary.likes.is_some() {
            // 累计值取最大：多节点重复上报时，较大的那个更新。
            // 参数先解包成 Option<i64> 再取引用，避免 &&Option<i64> 的多重借用
            // 让 tokio-postgres 无法推断 ToSql 实现。
            let watched = summary.watched.map(|value| value as i64);
            let likes = summary.likes.map(|value| value as i64);
            // 分两句写，避免「没采到的数据」被写成 0：
            //   - 有值时才更新，且取较大者（多节点重复上报，累计值单调递增）
            //   - 没值时保持 NULL，前端能区分「没采到」与「真的是 0」
            // $2 必须显式标类型：GREATEST 里 PostgreSQL 推断不出无类型参数，
            // 会报「error serializing parameter」。
            if watched.is_some() {
                tx.execute(
                    "UPDATE ll_sessions
                     SET watched=GREATEST(COALESCE(watched,0), $2::bigint)
                     WHERE session_id=$1",
                    &[&id, &watched],
                )
                .await?;
            }
            if likes.is_some() {
                tx.execute(
                    "UPDATE ll_sessions
                     SET likes=GREATEST(COALESCE(likes,0), $2::bigint)
                     WHERE session_id=$1",
                    &[&id, &likes],
                )
                .await?;
            }
        }
        if !summary.online.is_empty() {
            // 同一毫秒可能有多个采样点（多节点借用同一服务端锚点），
            // seq 从已有条数续接，不能用 at_ms 去重否则会丢数据。
            let existing: i64 = tx
                .query_one(
                    "SELECT count(*) FROM ll_online_samples WHERE session_id=$1",
                    &[&id],
                )
                .await?
                .get(0);
            let samples = summary
                .online
                .iter()
                .enumerate()
                .map(|(offset, sample)| {
                    json!({
                        "seq": (existing + offset as i64 + 1) as i32,
                        "at_ms": sample.at_ms,
                        "online": sample.online as i64,
                        "high_energy": sample.count as i64,
                    })
                })
                .collect::<Vec<_>>();
            // jsonb 参数必须先绑定到具名变量：直接写 &Value::Array(..) 是临时值，
            // 引用在下一条语句前就失效，tokio-postgres 会报参数序列化失败。
            let samples = Value::Array(samples);
            // 按内容去重：多节点可能采到同一个 (at_ms, online, high_energy)，
            // 重复上报同一份 summary 也会产生相同内容。seq 只是插入顺序，
            // 不能用来判重。
            tx.execute(
                "INSERT INTO ll_online_samples (session_id,seq,at_ms,online,high_energy)
                 SELECT $1, seq, at_ms, online, high_energy
                 FROM jsonb_to_recordset($2)
                 AS incoming(seq integer, at_ms bigint, online bigint, high_energy bigint)
                 WHERE NOT EXISTS (
                     SELECT 1 FROM ll_online_samples existing
                     WHERE existing.session_id = $1
                       AND existing.at_ms = incoming.at_ms
                       AND existing.online = incoming.online
                       AND existing.high_energy = incoming.high_energy
                 )
                 ON CONFLICT (session_id,seq) DO NOTHING",
                &[&id, &samples],
            )
            .await?;
        }
        if !summary.room_changes.is_empty() {
            // 变更记录按「内容」去重，不能按 seq：多节点各自从 1 开始编号，
            // 同一串变更会被插成多份。这里只在整场记录仍为空时写入完整序列，
            // 后续批次的重复上报直接忽略——变更序列本身就是从开播起累积的。
            let existing: i64 = tx
                .query_one(
                    "SELECT count(*) FROM ll_room_changes WHERE session_id=$1",
                    &[&id],
                )
                .await?
                .get(0);
            if existing == 0 {
                let changes = summary
                    .room_changes
                    .iter()
                    .enumerate()
                    .map(|(offset, change)| {
                        // 字段必须与 jsonb_to_recordset 的列类型一致：
                        // text 列接受 JSON string 或 null，bigint 同理。
                        json!({
                            "seq": (offset + 1) as i32,
                            "title": change.title,
                            "area": change.area,
                            "parent_area": change.parent_area,
                            "area_id": change.area_id.map(|v| v as i64),
                            "parent_area_id": change.parent_area_id.map(|v| v as i64),
                        })
                    })
                    .collect::<Vec<_>>();
                let changes = Value::Array(changes);
                tx.execute(
                    "INSERT INTO ll_room_changes (session_id,seq,title,area,parent_area,area_id,parent_area_id)
                     SELECT $1, seq, title, area, parent_area, area_id, parent_area_id
                     FROM jsonb_to_recordset($2)
                     AS incoming(seq integer, title text, area text, parent_area text, area_id bigint, parent_area_id bigint)
                     ON CONFLICT (session_id,seq) DO NOTHING",
                    &[&id, &changes],
                )
                .await?;
            }
        }

        Ok(())
    }

    /// 撤回一场直播：打上时间戳、并把它记进「不许再上传」的墓碑表。
    ///
    /// 不再删除数据行——管理员点错时可以调用 [`Self::restore`] 恢复。
    pub(crate) async fn withdraw(&self, id: Uuid, actor: Uuid) -> Result<(), ApiError> {
        let mut db = self.connect().await?;
        let tx = db.transaction().await?;
        session_lock(&tx, &id).await?;
        let count = tx
            .execute(
                "UPDATE ll_sessions
                 SET withdrawn_at_ms = (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint
                 WHERE session_id=$1",
                &[&id],
            )
            .await?;
        if count == 0 && !session_exists(&tx, id).await? {
            return Err(ApiError::not_found("unknown session"));
        }
        tx.execute(
            "INSERT INTO ll_withdrawals VALUES ($1) ON CONFLICT DO NOTHING",
            &[&id],
        )
        .await?;
        crate::auth::audit(&tx, actor, "withdraw_session", id).await?;
        tx.commit().await?;
        drop(db);
        self.cache.invalidate().await;
        Ok(())
    }

    /// 恢复一场被撤回的直播：清掉时间戳和墓碑，节点之后可以重新上传。
    pub(crate) async fn restore(&self, id: Uuid, actor: Uuid) -> Result<(), ApiError> {
        let mut db = self.connect().await?;
        let tx = db.transaction().await?;
        session_lock(&tx, &id).await?;
        let count = tx
            .execute(
                "UPDATE ll_sessions SET withdrawn_at_ms = NULL
                 WHERE session_id=$1 AND withdrawn_at_ms IS NOT NULL",
                &[&id],
            )
            .await?;
        let tombstone = tx
            .execute("DELETE FROM ll_withdrawals WHERE session_id=$1", &[&id])
            .await?;
        if count == 0 && tombstone == 0 {
            return Err(ApiError::not_found("session is not withdrawn"));
        }
        crate::auth::audit(&tx, actor, "restore_session", id).await?;
        tx.commit().await?;
        drop(db);
        self.cache.invalidate().await;
        Ok(())
    }
}
