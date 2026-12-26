-- 演唱识别（定歌名）：曲库 + 识别结果。
--
-- 曲库由人工维护（或经歌词来源导入），歌词只用于服务端匹配：公开接口绝不返回歌词正文。
-- 识别结果另存一张表，不改写节点上传的原始行（ll_songs）。

CREATE TABLE IF NOT EXISTS ll_library_songs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL,
    artist text NOT NULL DEFAULT '',
    -- 唯一键用的归一化形式：NFKC、去空白与标点、小写。
    normalized_title text NOT NULL,
    normalized_artist text NOT NULL DEFAULT '',
    -- 别名 / 译名 / 原名（原文，匹配时再归一化）。
    aliases text[] NOT NULL DEFAULT '{}',
    -- 'zh' / 'ja' / 'en' …，可空。
    language text,
    lyrics text NOT NULL,
    -- manual | lrclib | qq
    source text NOT NULL DEFAULT 'manual',
    source_key text,
    -- 停用后不参与匹配，也不出现在公开歌单里。
    disabled boolean NOT NULL DEFAULT false,
    created_by uuid REFERENCES ll_accounts(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
-- 同一首歌（同名同歌手）在未停用的曲库里只能有一条；停用的历史条目不占位。
CREATE UNIQUE INDEX IF NOT EXISTS ll_library_songs_unique
    ON ll_library_songs (normalized_title, normalized_artist) WHERE NOT disabled;
CREATE INDEX IF NOT EXISTS ll_library_songs_updated ON ll_library_songs (updated_at DESC, id);

-- 识别结果：每条「被选用版本」里的演唱源行一行。
CREATE TABLE IF NOT EXISTS ll_song_matches (
    song_id uuid PRIMARY KEY REFERENCES ll_songs ON DELETE CASCADE,
    -- 指向的曲库歌曲被删除时整行级联删除 → 该源行重新变为 pending。
    library_song_id uuid REFERENCES ll_library_songs ON DELETE CASCADE,
    -- auto / review / none：自动结果，曲库版本前进后过期重算；
    -- confirmed / rejected：人工决定，永不自动重算。
    status text NOT NULL CHECK (status IN ('auto','confirmed','review','none','rejected')),
    score real NOT NULL DEFAULT 0,
    -- [{library_song_id,title,artist,score}]，按分数降序，最多 5 个。
    candidates jsonb NOT NULL DEFAULT '[]',
    -- {asr_chars, lines_hit, lines_total, announced, subtitle_run_id, …}
    evidence jsonb NOT NULL DEFAULT '{}',
    -- 生成时的曲库版本；小于当前版本即过期。-1 表示被人工要求重算（rescan）。
    library_revision bigint NOT NULL DEFAULT 0,
    decided_by uuid REFERENCES ll_accounts(id),
    decided_at timestamptz,
    matched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ll_song_matches_library
    ON ll_song_matches (library_song_id) WHERE library_song_id IS NOT NULL;
-- worker 按版本扫「待处理 / 过期」的行。
CREATE INDEX IF NOT EXISTS ll_song_matches_pending
    ON ll_song_matches (library_revision) WHERE status IN ('auto','review','none');

-- 曲库版本号：曲库任意变更（新增 / 编辑 / 删除 / 停用）+1。
CREATE TABLE IF NOT EXISTS ll_songbook_meta (
    key text PRIMARY KEY,
    library_revision bigint NOT NULL
);
INSERT INTO ll_songbook_meta (key, library_revision) VALUES ('library_revision', 0)
    ON CONFLICT (key) DO NOTHING;
