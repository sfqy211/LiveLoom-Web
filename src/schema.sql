CREATE TABLE IF NOT EXISTS ll_sessions (
    session_id uuid PRIMARY KEY,
    streamer_uid text NOT NULL,
    room_id text NOT NULL,
    streamer_name text NOT NULL,
    title text NOT NULL,
    -- 开播锚点，来自 B 站 live_time（Unix 毫秒）
    live_start_ms bigint NOT NULL,
    -- 最晚一条归档事件的时间 +1ms（Unix 毫秒），同样来自 B 站事件时间。
    -- 注意：这是「录到这里」不是「主播几点下播」。
    observed_until_ms bigint NOT NULL,
    -- 是否已确认本场结束（收到下播/切断）。未结束时不统计汇总数据。
    ended boolean NOT NULL DEFAULT false,
    -- 下播时间，Unix 毫秒。来自 PREPARING.send_time；缺失时借用邻近服务端
    -- 事件时间，仍缺失则为 NULL（不拿本机时钟冒充）。
    live_end_ms bigint,
    -- 下播时间的来源，便于排查：preparing_send_time / borrowed / cutoff
    end_source text,
    -- 累计看过人数（WATCHED_CHANGE 最终值）
    watched bigint,
    -- 点赞总数（LIKE_INFO_V3_UPDATE 最终值，累计值不是增量）
    likes bigint
);

-- 在线人数时间序列。B 站不给这条数据时间戳，`at_ms` 借用同场次里最近一条
-- 服务端事件的时间，因此仍落在统一的服务端时间轴上。
CREATE TABLE IF NOT EXISTS ll_online_samples (
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    -- 单调递增序号。同一毫秒可能有多个采样（多个节点借用同一个服务端锚点），
    -- 用 at_ms 做主键会丢掉后到的点。
    seq integer NOT NULL,
    at_ms bigint NOT NULL,
    online bigint NOT NULL,
    high_energy bigint NOT NULL,
    PRIMARY KEY (session_id, seq)
);

CREATE INDEX IF NOT EXISTS ll_online_samples_timeline
    ON ll_online_samples (session_id, at_ms);

-- 标题/分区变更记录。B 站没有为这类变更下发时间
-- （ROOM_CHANGE.sub_session_key 里的 sub_time 是本场开播时间，不是变更时刻），
-- 因此只保留发生顺序与内容。
CREATE TABLE IF NOT EXISTS ll_room_changes (
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    seq integer NOT NULL,
    title text NOT NULL,
    area text,
    parent_area text,
    area_id bigint,
    parent_area_id bigint,
    PRIMARY KEY (session_id, seq)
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
