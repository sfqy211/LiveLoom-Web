-- Stage 2 产物：音频转写字幕批次与 AI 分析报告。
-- 与弹幕批次（ll_batches）分表、分开去重：各自的上传端点和重试互不阻塞。
CREATE TABLE IF NOT EXISTS ll_subtitle_batches (
    batch_id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    digest bytea NOT NULL,
    node_id uuid REFERENCES ll_nodes (id),
    room_id text NOT NULL,
    window_start_ms bigint NOT NULL,
    window_end_ms bigint NOT NULL,
    received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (window_end_ms > window_start_ms)
);
CREATE INDEX IF NOT EXISTS ll_subtitle_batches_session ON ll_subtitle_batches (session_id);
CREATE INDEX IF NOT EXISTS ll_subtitle_batches_node ON ll_subtitle_batches (node_id);

CREATE TABLE IF NOT EXISTS ll_subtitles (
    batch_id uuid NOT NULL REFERENCES ll_subtitle_batches ON DELETE CASCADE,
    seq integer NOT NULL,
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    start_ms bigint NOT NULL,
    end_ms bigint NOT NULL,
    text text NOT NULL,
    language text,
    speaker text,
    confidence real,
    source text NOT NULL,
    PRIMARY KEY (batch_id, seq),
    CHECK (end_ms > start_ms)
);
CREATE INDEX IF NOT EXISTS ll_subtitles_timeline ON ll_subtitles (session_id, start_ms, end_ms);

-- 分析报告没有批次号：按 (session_id, generated_at_ms) 幂等去重，内容不同则 409。
CREATE TABLE IF NOT EXISTS ll_analysis_reports (
    id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    node_id uuid REFERENCES ll_nodes (id),
    digest bytea NOT NULL,
    room_id text NOT NULL,
    window_start_ms bigint NOT NULL,
    window_end_ms bigint NOT NULL,
    provider text NOT NULL,
    model text NOT NULL,
    generated_at_ms bigint NOT NULL,
    summary text NOT NULL,
    highlights jsonb NOT NULL,
    topics jsonb NOT NULL,
    keywords jsonb NOT NULL,
    danmaku_context_included boolean NOT NULL,
    chat_tokens_used bigint NOT NULL,
    received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (session_id, generated_at_ms)
);
CREATE INDEX IF NOT EXISTS ll_analysis_reports_session
    ON ll_analysis_reports (session_id, window_start_ms, generated_at_ms);
CREATE INDEX IF NOT EXISTS ll_analysis_reports_node ON ll_analysis_reports (node_id);

-- 一首歌一个定稿区间，重传仍使用相同的 song_id。
CREATE TABLE IF NOT EXISTS ll_songs (
    song_id uuid PRIMARY KEY,
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    node_id uuid REFERENCES ll_nodes (id),
    digest bytea NOT NULL,
    start_ms bigint NOT NULL,
    end_ms bigint NOT NULL,
    singing_ms bigint NOT NULL CHECK (singing_ms > 0 AND singing_ms <= end_ms-start_ms),
    needs_review boolean NOT NULL
);
CREATE INDEX IF NOT EXISTS ll_songs_session ON ll_songs(session_id,start_ms,end_ms);
