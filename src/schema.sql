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
    -- 由 payload.timestamp（Unix 秒）换算出的事件时间，供排序与缺口计算
    event_ts_ms bigint NOT NULL,
    -- 完整的共享内核 DanmakuEvent，公开归档原样发布
    payload jsonb NOT NULL,
    PRIMARY KEY (session_id, message_id)
);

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
CREATE TABLE IF NOT EXISTS ll_dirty_sessions (session_id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS ll_publication (
    singleton boolean PRIMARY KEY CHECK (singleton),
    index_dirty boolean NOT NULL
);
INSERT INTO ll_publication VALUES (TRUE, TRUE) ON CONFLICT DO NOTHING;
