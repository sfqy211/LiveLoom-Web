CREATE TABLE IF NOT EXISTS ll_sessions (
    session_id uuid PRIMARY KEY,
    streamer_uid text NOT NULL,
    room_id text NOT NULL,
    streamer_name text NOT NULL,
    title text NOT NULL,
    -- 开播锚点，来自 B 站 live_time（Unix 毫秒）
    live_start_ms bigint NOT NULL,
    -- 最晚一条归档事件的时间 +1ms（Unix 毫秒），同样来自 B 站事件时间
    observed_until_ms bigint NOT NULL
);

CREATE TABLE IF NOT EXISTS ll_events (
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    -- message_id 就是共享内核 DanmakuEvent::id
    message_id text NOT NULL,
    -- 事件类型原文（danmaku / gift / entry / superChat / guard / like）
    event_type text NOT NULL,
    -- 归类：chat / gift / activity，与 @danmaku-kit/ui 的 eventCategory 一致
    category text NOT NULL,
    -- 发送者 uid，0 表示事件没有发送者（系统行）
    uid bigint NOT NULL DEFAULT 0,
    -- 发送者昵称，空串表示无
    username text NOT NULL DEFAULT '',
    -- 由 payload.timestamp（Unix 秒）换算出的事件时间，供排序与游标分页
    event_ts_ms bigint NOT NULL,
    -- 完整的共享内核 DanmakuEvent，读取时原样返回
    payload jsonb NOT NULL,
    PRIMARY KEY (session_id, message_id)
);

-- 单场时间线：按游标顺序扫描
CREATE INDEX IF NOT EXISTS ll_events_timeline
    ON ll_events (session_id, event_ts_ms, message_id);

-- 按栏目过滤：先定位 session + category，再按时间排序
CREATE INDEX IF NOT EXISTS ll_events_category
    ON ll_events (session_id, category, event_ts_ms, message_id);

-- 用户维度查询：某 uid 在哪些场次出现过
CREATE INDEX IF NOT EXISTS ll_events_uid
    ON ll_events (uid, event_ts_ms) WHERE uid > 0;

CREATE TABLE IF NOT EXISTS ll_batches (
    batch_id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    digest bytea NOT NULL
);

CREATE TABLE IF NOT EXISTS ll_nodes (
    id uuid PRIMARY KEY,
    name text NOT NULL,
    token_digest bytea NOT NULL UNIQUE CHECK (octet_length(token_digest) = 32),
    created_at_ms bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint),
    revoked_at_ms bigint
);

ALTER TABLE ll_batches ADD COLUMN IF NOT EXISTS node_id uuid REFERENCES ll_nodes (id);

CREATE TABLE IF NOT EXISTS ll_withdrawals (session_id uuid PRIMARY KEY);
