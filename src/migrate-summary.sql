-- 场次汇总：给 ll_sessions 补结束标志、下播时间与状态类最终值。
--
-- 背景：B 站下播命令 `PREPARING` 带服务端 `send_time`，可以据此确认真实下播
-- 时间，不再拿「最后一条事件时间」冒充。状态类数据（看过人数、点赞总数）
-- 在 payload 里没有时间字段，只能在场次维度保留最终值。
--
-- 幂等：可重复执行。

ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS ended boolean NOT NULL DEFAULT false;
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS live_end_ms bigint;
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS end_source text;
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS watched bigint;
ALTER TABLE ll_sessions ADD COLUMN IF NOT EXISTS likes bigint;

-- 在线采样改用 seq 主键：同一毫秒可能有多个采样点，at_ms 做主键会丢数据。
-- 老版本若已建表且主键是 (session_id, at_ms)，直接重建（该表是采样点，可重采）。
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'll_online_samples' AND column_name = 'seq'
    ) THEN
        RETURN;
    END IF;
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'll_online_samples' AND column_name = 'at_ms'
    ) THEN
        DROP TABLE ll_online_samples;
    END IF;
END $$;
