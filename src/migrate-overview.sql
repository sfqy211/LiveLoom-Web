-- 归档事件只追加。最小统计粒度为一小时，保留场次 ID 以便即时过滤撤回。
-- 迁移和触发器安装在同一个事务中，回填期间不能有并发写入越过触发器。
DO $$
BEGIN
    IF to_regclass('ll_overview_hours') IS NOT NULL THEN
        RETURN;
    END IF;
    LOCK TABLE ll_events IN SHARE ROW EXCLUSIVE MODE;
    CREATE TABLE ll_overview_hours (
        session_id uuid NOT NULL REFERENCES ll_sessions ON DELETE CASCADE,
        hour_ms bigint NOT NULL,
        events bigint NOT NULL,
        entries bigint NOT NULL,
        chats bigint NOT NULL,
        gifts bigint NOT NULL,
        PRIMARY KEY (hour_ms, session_id)
    );
    CREATE INDEX ll_overview_session ON ll_overview_hours (session_id);

    INSERT INTO ll_overview_hours (session_id, hour_ms, events, entries, chats, gifts)
    SELECT session_id, event_ts_ms / 3600000 * 3600000, count(*),
           count(*) FILTER (WHERE event_type = 'entry'),
           count(*) FILTER (WHERE event_type = 'danmaku'),
           count(*) FILTER (WHERE category = 'gift')
    FROM ll_events
    GROUP BY 1, 2;
END $$;

-- 语句级触发器每批只运行一次。新行表仅包含实际写入的事件，重复上报不重复计数。
CREATE OR REPLACE FUNCTION ll_add_overview_hours() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
    INSERT INTO ll_overview_hours AS h (session_id, hour_ms, events, entries, chats, gifts)
    SELECT session_id, event_ts_ms / 3600000 * 3600000, count(*),
           count(*) FILTER (WHERE event_type = 'entry'),
           count(*) FILTER (WHERE event_type = 'danmaku'),
           count(*) FILTER (WHERE category = 'gift')
    FROM inserted_events
    GROUP BY 1, 2
    ORDER BY 2, 1
    ON CONFLICT (hour_ms, session_id) DO UPDATE SET
        events = h.events + excluded.events,
        entries = h.entries + excluded.entries,
        chats = h.chats + excluded.chats,
        gifts = h.gifts + excluded.gifts;
    RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER ll_refresh_overview_hours
AFTER INSERT ON ll_events
REFERENCING NEW TABLE AS inserted_events
FOR EACH STATEMENT EXECUTE FUNCTION ll_add_overview_hours();
