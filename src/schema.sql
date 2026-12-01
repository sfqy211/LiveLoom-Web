CREATE TABLE IF NOT EXISTS ll_sessions (
    session_id uuid PRIMARY KEY,
    streamer_uid text NOT NULL,
    room_id text NOT NULL,
    streamer_name text NOT NULL,
    title text NOT NULL,
    live_start_ms bigint NOT NULL,
    observed_until_ms bigint NOT NULL,
    coverage jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS ll_events (
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    message_id text NOT NULL,
    event_ts_ms bigint NOT NULL,
    kind text NOT NULL CHECK (kind IN ('danmaku', 'subtitle')),
    text text NOT NULL,
    PRIMARY KEY (session_id, message_id)
);

CREATE TABLE IF NOT EXISTS ll_batches (
    batch_id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    digest bytea NOT NULL
);

CREATE TABLE IF NOT EXISTS ll_withdrawals (session_id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS ll_dirty_sessions (session_id uuid PRIMARY KEY);
CREATE TABLE IF NOT EXISTS ll_publication (
    singleton boolean PRIMARY KEY CHECK (singleton),
    index_dirty boolean NOT NULL
);
INSERT INTO ll_publication VALUES (TRUE, TRUE) ON CONFLICT DO NOTHING;
