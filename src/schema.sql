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

-- 封面。录制节点开播时从 B 站房间信息里带回来（`user_cover`），老节点不上传就保持 NULL。
-- 单独一句 ALTER 而不是并进上面的 CREATE：已有的库要能原地加上这一列。
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS cover_url text;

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

-- 主播的归属：社团（org）与分区（division）。
--
-- 两个字段各自独立：
-- - org 为空 = 个人势/其他社团（不属于任何已登记公会）；这部分主播仍然可以有分区。
-- - division 可以为空（只标了社团、没细分）。
-- 一张单独的表而不是 ll_sessions 的列：归属是「人」的属性，不是某一场直播的，
-- 主播改名、换房间都不影响它。
CREATE TABLE IF NOT EXISTS ll_streamer_profiles (
    streamer_uid text PRIMARY KEY,
    -- 所属社团。空串和 NULL 都按「个人势/其他社团」处理。
    org text,
    -- 所属分区（社团下的分区，或者个人势/其他社团主播自己的分区）。
    division text,
    -- 主播头像。录制端开播时从 B 站房间信息里带回来（`face`），老数据为空。
    avatar_url text,
    -- org 的来源：auto = 录制端从公会接口抓取；manual = 管理员在管理端改过。
    -- NULL 表示没有来源信息（老数据），下次自动抓取会补写。
    org_source text,
    updated_at_ms bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint)
);

-- 已有的库要能原地加上头像列。
ALTER TABLE ll_streamer_profiles ADD COLUMN IF NOT EXISTS avatar_url text;
ALTER TABLE ll_streamer_profiles ADD COLUMN IF NOT EXISTS org_source text;

-- 软撤回。以前撤回是直接 DELETE 行，管理员在界面上点错就永久丢失；
-- 现在只打一个时间戳，公开查询过滤掉它，管理员可以恢复。
--
-- 和 ll_withdrawals 的分工：
-- - ll_withdrawals 决定「还能不能再上传」，恢复时删除；
-- - withdrawn_at_ms 决定「公开站看不看得见」，恢复时清空。
-- 两张表都必须有：老版本是硬删场次行，那些场次只剩墓碑，没有行可打时间戳。
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS withdrawn_at_ms bigint;

-- 公开查询几乎都会带这个条件，建个部分索引让「未撤回」的扫描保持廉价。
CREATE INDEX IF NOT EXISTS ll_sessions_visible
    ON ll_sessions (streamer_uid, live_start_ms DESC)
    WHERE withdrawn_at_ms IS NULL;

CREATE TABLE IF NOT EXISTS ll_announcements (
    id uuid PRIMARY KEY,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
    body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 5000),
    published_at_ms bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::bigint),
    revision integer NOT NULL DEFAULT 1 CHECK (revision > 0)
);
