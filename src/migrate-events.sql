-- 把 ll_events 从「payload jsonb 单列」迁移到「事件字段提列 + payload 保留完整事件」。
--
-- 背景：归档查询改为走数据库 API，需要按 event_type / category / uid 过滤并建索引。
-- 旧的 payload jsonb 只适合整场原样输出，无法支撑跨场次检索。
--
-- 幂等：可重复执行。新列用 ADD COLUMN IF NOT EXISTS，回填只在列仍为空时进行。

ALTER TABLE ll_events ADD COLUMN IF NOT EXISTS event_type text;
ALTER TABLE ll_events ADD COLUMN IF NOT EXISTS category text;
ALTER TABLE ll_events ADD COLUMN IF NOT EXISTS uid bigint;
ALTER TABLE ll_events ADD COLUMN IF NOT EXISTS username text;

-- 已完成迁移的库只查系统目录，避免每次启动都扫描两遍历史事件。
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_attribute
        WHERE attrelid = 'll_events'::regclass
          AND attname IN ('event_type', 'category', 'uid', 'username')
          AND NOT attnotnull AND NOT attisdropped
    ) THEN
        RETURN;
    END IF;

    -- 从 payload 回填。payload 是完整的 DanmakuEvent：
    --   type  -> event_type
    --   uid   -> uid（u64，0 表示无发送者）
    --   username -> username
    UPDATE ll_events SET
        event_type = COALESCE(event_type, payload->>'type'),
        uid = COALESCE(uid, COALESCE((payload->>'uid')::bigint, 0)),
        username = COALESCE(username, COALESCE(payload->>'username', ''))
    WHERE event_type IS NULL OR uid IS NULL OR username IS NULL;

    -- 分类规则与 DanmakuKit 的 eventCategory 一致。
    UPDATE ll_events SET category = CASE
        WHEN event_type IN (
            'gift', 'guard', 'superChat', 'superChatDelete',
            'redEnvelopeStart', 'redEnvelopeResult',
            'lotteryStart', 'lotteryResult', 'mvp'
        ) THEN 'gift'
        WHEN event_type IN (
            'entry', 'entryEffect', 'like', 'likes', 'userBlock',
            'roomMeta', 'roomMuteOn', 'roomMuteOff',
            'watched', 'online', 'onlineRank',
            'modAssign', 'modRevoke', 'modList'
        ) THEN 'activity'
        ELSE 'chat'
    END
    WHERE category IS NULL;
END $$;

-- 回填完成后收紧约束。
ALTER TABLE ll_events ALTER COLUMN event_type SET NOT NULL;
ALTER TABLE ll_events ALTER COLUMN category SET NOT NULL;
ALTER TABLE ll_events ALTER COLUMN uid SET DEFAULT 0;
ALTER TABLE ll_events ALTER COLUMN uid SET NOT NULL;
ALTER TABLE ll_events ALTER COLUMN username SET DEFAULT '';
ALTER TABLE ll_events ALTER COLUMN username SET NOT NULL;

-- 查询索引（与 schema.sql 中的定义一致）。
CREATE INDEX IF NOT EXISTS ll_events_timeline
    ON ll_events (session_id, event_ts_ms, message_id);
CREATE INDEX IF NOT EXISTS ll_events_category
    ON ll_events (session_id, category, event_ts_ms, message_id);
CREATE INDEX IF NOT EXISTS ll_events_uid
    ON ll_events (uid, event_ts_ms) WHERE uid > 0;
