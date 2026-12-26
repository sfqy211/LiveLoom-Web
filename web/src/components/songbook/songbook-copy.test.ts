import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api"
import { beijingMs } from "@/test/fixtures/api-sessions"
import {
  absoluteStart,
  describeBeijingTime,
  describeCalendarDay,
  describeOffset,
  describeSongbookError,
  formatOffsetClock,
  daysInMonth,
  firstWeekday,
  languageLabel,
  monthLabel,
  sessionLink,
  shiftMonth,
} from "./songbook-copy"

describe("直播内时间点", () => {
  it("绝对时刻原样返回；开播后的偏移加上开播时间", () => {
    const live = beijingMs("2026-12-13", "18:47:06")
    expect(absoluteStart(live, live + 2_531_000)).toBe(live + 2_531_000)
    expect(absoluteStart(live, 2_531_000)).toBe(live + 2_531_000)
    expect(absoluteStart(live, 0)).toBe(live)
  })

  it("场次深链带着定位时刻", () => {
    expect(sessionLink("abc", 123)).toBe("/sessions/abc?at=123")
  })

  it("直播内的时钟是 H:MM:SS，坏数据按 0 处理", () => {
    expect(formatOffsetClock(0)).toBe("0:00:00")
    expect(formatOffsetClock(42 * 60_000 + 17_000)).toBe("0:42:17")
    expect(formatOffsetClock(3_600_000)).toBe("1:00:00")
    expect(formatOffsetClock(26 * 3_600_000 + 5_000)).toBe("26:00:05")
    expect(formatOffsetClock(-5)).toBe("0:00:00")
    expect(formatOffsetClock(Number.NaN)).toBe("0:00:00")
  })

  it("「开播后 X 小时 Y 分」", () => {
    expect(describeOffset(42 * 60_000 + 17_000)).toBe("开播后 42 分钟")
    expect(describeOffset(3_600_000 + 20 * 60_000)).toBe("开播后 1 小时 20 分")
    expect(describeOffset(10_000)).toBe("开播后 不足 1 分钟")
  })

  it("北京时间：同一天只写时刻，跨过零点带上月日", () => {
    const live = beijingMs("2026-12-13", "23:30:00")
    expect(describeBeijingTime(live + 10 * 60_000, live)).toBe("23:40:00")
    expect(describeBeijingTime(live + 60 * 60_000, live)).toBe("12-14 00:30:00")
  })

  it("日历格子的说明写清几场、有没有演唱", () => {
    expect(describeCalendarDay("2026-12-13", [])).toBe("2026-12-13 周日 · 没有直播")
    expect(describeCalendarDay("2026-12-14", [{ song_count: 0 }])).toBe("2026-12-14 周一 · 1 场")
    expect(describeCalendarDay("2026-12-13", [{ song_count: 0 }, { song_count: 3 }])).toBe("2026-12-13 周日 · 2 场，有演唱")
  })
})

describe("月份运算", () => {
  it("月份加减跨年进位", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01")
    expect(shiftMonth("2027-01", -1)).toBe("2026-12")
    expect(shiftMonth("2026-12", -12)).toBe("2025-12")
    expect(shiftMonth("2026-06", 0)).toBe("2026-06")
    expect(shiftMonth("bad", 1)).toBe("bad")
  })

  it("每个月有几天、1 号是星期几（周一开头）", () => {
    expect(daysInMonth("2026-12")).toBe(31)
    expect(daysInMonth("2026-02")).toBe(28)
    expect(daysInMonth("2024-02")).toBe(29)
    expect(firstWeekday("2026-12")).toBe(1) // 2026-12-01 是周二
    expect(firstWeekday("2026-06")).toBe(0) // 2026-06-01 是周一
    expect(daysInMonth("nope")).toBe(0)
  })

  it("月份标签与某一时刻所在的月份", () => {
    expect(monthLabel("2026-12")).toBe("2026年12月")
    expect(monthLabel("2026-01")).toBe("2026年1月")
  })
})

describe("语种标签", () => {
  it("翻译常见的几种，其余原样显示，空值不显示", () => {
    expect(languageLabel("zh")).toBe("中文")
    expect(languageLabel("JA")).toBe("日语")
    expect(languageLabel("xx")).toBe("xx")
    expect(languageLabel(null)).toBeUndefined()
    expect(languageLabel("  ")).toBeUndefined()
  })
})

describe("describeSongbookError", () => {
  it.each([
    { kind: "missing" as const, status: 404, title: "内容不存在或已被撤回" },
    { kind: "invalid" as const, status: 422, title: "这个请求无法完成" },
    { kind: "network" as const, status: 0, title: "歌单没能取回来" },
    { kind: "parse" as const, status: 200, title: "歌单数据读不懂" },
    { kind: "http" as const, status: 503, title: "归档服务暂时不可用" },
    { kind: "http" as const, status: 500, title: "归档服务出了点问题" },
  ])("$kind（$status）给出「$title」，并说清下一步", ({ kind, status, title }) => {
    const copy = describeSongbookError(new ApiError(kind, "原始原因", status))
    expect(copy.title).toBe(title)
    expect(copy.description.length).toBeGreaterThan(10)
  })

  it("可以换一个名词：日程、演唱记录", () => {
    expect(describeSongbookError(new ApiError("network", "", 0), "日程").title).toBe("日程没能取回来")
    expect(describeSongbookError(new ApiError("parse", "", 200), "演唱记录").title).toBe("演唱记录数据读不懂")
  })
})
