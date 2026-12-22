-- Public aliases never expose a device name or the login name.
ALTER TABLE ll_accounts ADD COLUMN IF NOT EXISTS contributor_id uuid DEFAULT gen_random_uuid();
ALTER TABLE ll_nodes ADD COLUMN IF NOT EXISTS contributor_id uuid DEFAULT gen_random_uuid();

CREATE TABLE IF NOT EXISTS ll_recognition_runs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
    node_id uuid REFERENCES ll_nodes(id),
    contributor_id uuid NOT NULL,
    owner_id uuid REFERENCES ll_accounts(id),
    kind text NOT NULL CHECK (kind IN ('subtitle','analysis','song')),
    client_key text NOT NULL,
    meta jsonb NOT NULL,
    withdrawn boolean NOT NULL DEFAULT false,
    pinned boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ll_run_identity ON ll_recognition_runs
    (session_id,kind,coalesce(node_id,'00000000-0000-0000-0000-000000000000'::uuid),client_key);
CREATE UNIQUE INDEX IF NOT EXISTS ll_run_pin ON ll_recognition_runs(session_id,kind) WHERE pinned;

ALTER TABLE ll_subtitle_batches ADD COLUMN IF NOT EXISTS run_id uuid REFERENCES ll_recognition_runs(id);
ALTER TABLE ll_analysis_reports ADD COLUMN IF NOT EXISTS run_id uuid REFERENCES ll_recognition_runs(id);
ALTER TABLE ll_songs ADD COLUMN IF NOT EXISTS run_id uuid REFERENCES ll_recognition_runs(id);
ALTER TABLE ll_songs ADD COLUMN IF NOT EXISTS title_guess text;
ALTER TABLE ll_songs ADD COLUMN IF NOT EXISTS performance_type text NOT NULL DEFAULT 'unknown';
ALTER TABLE ll_songs ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '{}';
ALTER TABLE ll_analysis_reports DROP CONSTRAINT IF EXISTS ll_analysis_reports_session_id_generated_at_ms_key;
CREATE UNIQUE INDEX IF NOT EXISTS ll_run_report_time ON ll_analysis_reports(run_id,generated_at_ms);
CREATE INDEX IF NOT EXISTS ll_subtitle_run ON ll_subtitle_batches(run_id,window_start_ms);
CREATE INDEX IF NOT EXISTS ll_song_run ON ll_songs(run_id,start_ms);

-- Pre-version uploads retain the only verifiable identity: the uploading node.
INSERT INTO ll_recognition_runs(session_id,node_id,contributor_id,owner_id,kind,client_key,meta)
SELECT x.session_id,x.node_id,coalesce(a.contributor_id,n.contributor_id,gen_random_uuid()),n.account_id,
       x.kind,x.client_key,jsonb_build_object('model',x.model,'legacy',true)
FROM (
    SELECT session_id,node_id,'subtitle' AS kind,'legacy' AS client_key,'旧版字幕' AS model FROM ll_subtitle_batches WHERE run_id IS NULL
    UNION
    SELECT session_id,node_id,'song','legacy','旧版演唱检测' FROM ll_songs WHERE run_id IS NULL
    UNION
    SELECT session_id,node_id,'analysis','legacy:' || provider || ':' || model,model FROM ll_analysis_reports WHERE run_id IS NULL
) x LEFT JOIN ll_nodes n ON n.id=x.node_id LEFT JOIN ll_accounts a ON a.id=n.account_id
ON CONFLICT DO NOTHING;
UPDATE ll_subtitle_batches b SET run_id=r.id FROM ll_recognition_runs r WHERE b.run_id IS NULL
 AND r.session_id=b.session_id AND r.node_id IS NOT DISTINCT FROM b.node_id AND r.kind='subtitle' AND r.client_key='legacy';
UPDATE ll_analysis_reports b SET run_id=r.id FROM ll_recognition_runs r WHERE b.run_id IS NULL
 AND r.session_id=b.session_id AND r.node_id IS NOT DISTINCT FROM b.node_id AND r.kind='analysis'
 AND r.client_key='legacy:' || b.provider || ':' || b.model;
UPDATE ll_songs b SET run_id=r.id FROM ll_recognition_runs r WHERE b.run_id IS NULL
 AND r.session_id=b.session_id AND r.node_id IS NOT DISTINCT FROM b.node_id AND r.kind='song' AND r.client_key='legacy';

CREATE TABLE IF NOT EXISTS ll_run_coverage (
    run_id uuid NOT NULL REFERENCES ll_recognition_runs ON DELETE CASCADE,
    start_ms bigint NOT NULL,
    end_ms bigint NOT NULL CHECK(end_ms>start_ms),
    PRIMARY KEY(run_id,start_ms,end_ms)
);
CREATE TABLE IF NOT EXISTS ll_source_votes (
    account_id uuid NOT NULL REFERENCES ll_accounts,
    run_a uuid NOT NULL REFERENCES ll_recognition_runs ON DELETE CASCADE,
    run_b uuid NOT NULL REFERENCES ll_recognition_runs ON DELETE CASCADE,
    start_ms bigint NOT NULL,
    choice text NOT NULL CHECK(choice IN ('a','b','tie','unclear','timing')),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(account_id,run_a,run_b,start_ms),
    CHECK(run_a<run_b)
);
CREATE TABLE IF NOT EXISTS ll_source_actions (
    id bigserial PRIMARY KEY,
    run_id uuid NOT NULL REFERENCES ll_recognition_runs ON DELETE CASCADE,
    actor_id uuid NOT NULL REFERENCES ll_accounts,
    action text NOT NULL,
    reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ll_event_sources (
    batch_id uuid NOT NULL REFERENCES ll_batches ON DELETE CASCADE,
    message_id text NOT NULL,
    PRIMARY KEY(batch_id,message_id)
);
