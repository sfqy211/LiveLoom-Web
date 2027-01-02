-- 主播「会唱歌单」（可点曲目）。
--
-- 与 ll_song_matches（客观演唱历史）分开存储：
-- - 人工录入 / 批量导入 / 识别自动收录三条来源共用一张表；
-- - 关联 ll_library_songs 后，读取时实时汇总该主播的演唱次数与最近演唱时间；
-- - 删掉已识别的曲目时默认软隐藏（hidden = true），避免下次识别或同步又把它加回来。

CREATE TABLE IF NOT EXISTS ll_streamer_repertoire (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    streamer_uid text NOT NULL,
    library_song_id uuid REFERENCES ll_library_songs(id) ON DELETE SET NULL,
    title text NOT NULL,
    artist text NOT NULL DEFAULT '',
    -- 唯一键用的归一化形式：NFKC、去空白与标点、小写。
    normalized_title text NOT NULL,
    normalized_artist text NOT NULL DEFAULT '',
    language text,
    tags text[] NOT NULL DEFAULT '{}',
    remark text NOT NULL DEFAULT '',
    clip_url text,
    featured boolean NOT NULL DEFAULT false,
    -- manual | import | recognized
    source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import','recognized')),
    hidden boolean NOT NULL DEFAULT false,
    created_by uuid REFERENCES ll_accounts(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ll_streamer_repertoire_unique
    ON ll_streamer_repertoire (streamer_uid, normalized_title, normalized_artist);
CREATE INDEX IF NOT EXISTS ll_streamer_repertoire_streamer_visible
    ON ll_streamer_repertoire (streamer_uid, featured DESC, updated_at DESC, id) WHERE NOT hidden;
CREATE INDEX IF NOT EXISTS ll_streamer_repertoire_library
    ON ll_streamer_repertoire (streamer_uid, library_song_id) WHERE library_song_id IS NOT NULL;

ALTER TABLE ll_streamer_repertoire ADD COLUMN IF NOT EXISTS clip_url text;

-- 主播歌单的公开页展示设置：全量展示（all）或分页展示（paginated）及每页条数。
CREATE TABLE IF NOT EXISTS ll_streamer_repertoire_settings (
    streamer_uid text PRIMARY KEY,
    display_mode text NOT NULL DEFAULT 'all' CHECK (display_mode IN ('all', 'paginated')),
    page_size integer NOT NULL DEFAULT 30 CHECK (page_size BETWEEN 10 AND 200),
    updated_by uuid REFERENCES ll_accounts(id),
    updated_at timestamptz NOT NULL DEFAULT now()
);
