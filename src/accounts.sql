-- 访客没有账号。浏览器会话使用独立的持久表，清空统计缓存不会影响登录。
CREATE TABLE IF NOT EXISTS ll_accounts (
    id uuid PRIMARY KEY,
    username text NOT NULL,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('contributor','admin','super_admin')),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ll_account_name ON ll_accounts (lower(username));

CREATE TABLE IF NOT EXISTS ll_web_sessions (
    digest bytea PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES ll_accounts,
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS ll_web_sessions_expiry ON ll_web_sessions(expires_at);
CREATE INDEX IF NOT EXISTS ll_web_sessions_account ON ll_web_sessions(account_id);
ALTER TABLE ll_nodes ADD COLUMN IF NOT EXISTS account_id uuid REFERENCES ll_accounts(id);
CREATE INDEX IF NOT EXISTS ll_account_nodes ON ll_nodes(account_id);
CREATE TABLE IF NOT EXISTS ll_audit (
    id bigserial PRIMARY KEY,
    actor_id uuid NOT NULL REFERENCES ll_accounts,
    action text NOT NULL,
    target text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- ll_batches 仍然承担重试去重。只有保存了原始载荷的新提交可以单独撤销。
CREATE TABLE IF NOT EXISTS ll_submissions (
    batch_id uuid PRIMARY KEY REFERENCES ll_batches ON DELETE CASCADE,
    sequence bigserial UNIQUE NOT NULL,
    payload jsonb NOT NULL,
    received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    included boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ll_batches_session ON ll_batches(session_id);
CREATE INDEX IF NOT EXISTS ll_batches_node ON ll_batches(node_id);
CREATE INDEX IF NOT EXISTS ll_submissions_profile ON ll_submissions ((payload->>'streamer_uid'),sequence DESC)
    WHERE included AND (payload ? 'avatar_url' OR payload ? 'guild');

-- 新增事件与既有不可拆分数据分开标记。仅在首次向历史场次追加时快照原有汇总。
ALTER TABLE ll_events ADD COLUMN IF NOT EXISTS from_submission boolean NOT NULL DEFAULT false;
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS merge_empty boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS ll_merge_bases (
    session_id uuid PRIMARY KEY REFERENCES ll_sessions ON DELETE CASCADE,
    original jsonb NOT NULL,
    samples jsonb NOT NULL,
    changes jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS ll_profile_bases (
    streamer_uid text PRIMARY KEY,
    avatar_url text,
    avatar_sequence bigint NOT NULL DEFAULT 0,
    org text,
    org_source text
);

-- 停用也要下发给已同步过的节点，方便节点停止对应采集任务。
CREATE TABLE IF NOT EXISTS ll_default_rooms (
    room_id text PRIMARY KEY,
    remark text,
    enabled boolean NOT NULL
);

-- TODO: 后续再设计账号/IP 黑名单及解封流程。

CREATE TABLE IF NOT EXISTS ll_invitations (
    digest bytea PRIMARY KEY,
    issued_by uuid NOT NULL REFERENCES ll_accounts,
    expires_at timestamptz NOT NULL
);
