import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api"
import { beijingMs, roomChanges } from "@/test/fixtures/api-sessions"
import {
  categoryFilterLabel,
  describeRoomAreas,
  describeSessionError,
  describeSessionTimes,
  describeTimelineCount,
  formatRecordedUntil,
  sessionPageTitle,
  toCategoryFilter,
  toSearchCategory,
} from "./session-format"

const ENDED = {
  live_start_ms: beijingMs("2026-12-13", "18:47:06"),
  observed_until_ms: beijingMs("2026-12-13", "20:38:48") + 1,
  ended: true,
  live_end_ms: beijingMs("2026-12-13", "20:38:48"),
}

describe("分类与 URL", () => {
  it("不传分类就是全部，传了就用它", () => {
    expect(toCategoryFilter(undefined)).toBe("all")
    expect(toCategoryFilter("gift")).toBe("gift")
    expect(toSearchCategory("all")).toBeUndefined()
    expect(toSearchCategory("chat")).toBe("chat")
  })

  it("分段控件的文案在数据回来前后不同", () => {
    const session = { event_count: 341, event_counts: { chat: 154, gift: 3, activity: 184 } }
    expect(categoryFilterLabel("all")).toBe("全部")
    expect(categoryFilterLabel("gift")).toBe("礼物")
    expect(categoryFilterLabel("all", session)).toBe("全部 341")
    expect(categoryFilterLabel("chat", session)).toBe("弹幕 154")
    expect(categoryFilterLabel("gift", session)).toBe("礼物 3")
    expect(categoryFilterLabel("activity", session)).toBe("动态 184")
  })
})

describe("时间段与时长", () => {
  it("已结束的场次用开播到下播，时长按毫秒算", () => {
    const times = describeSessionTimes(ENDED)
    expect(times.range).toBe("2026-12-13 18:47 – 20:38")
    expect(times.durationMs).toBe(ENDED.live_end_ms - ENDED.live_start_ms)
  })

  it("进行中的场次用「录到这里」的时刻", () => {
    const times = describeSessionTimes({
      ...ENDED,
      ended: false,
      live_end_ms: null,
      observed_until_ms: beijingMs("2026-12-13", "21:18:48"),
    })
    expect(times.range).toBe("2026-12-13 18:47 – 21:18")
  })

  it("跨天的场次在结束时刻前带上月日", () => {
    const times = describeSessionTimes({
      live_start_ms: beijingMs("2026-12-12", "22:04:27"),
      observed_until_ms: beijingMs("2026-12-13", "11:16:16"),
      ended: true,
      live_end_ms: beijingMs("2026-12-13", "11:16:16"),
    })
    expect(times.range).toBe("2026-12-12 22:04 – 12-13 11:16")
  })

  it("跨年时结束那边也写年份", () => {
    const times = describeSessionTimes({
      live_start_ms: beijingMs("2025-12-31", "23:12:35"),
      observed_until_ms: beijingMs("2026-01-01", "01:53:16"),
      ended: true,
      live_end_ms: beijingMs("2026-01-01", "01:53:16"),
    })
    expect(times.range).toBe("2025-12-31 23:12 – 2026-01-01 01:53")
  })

  it("结束时刻早于开播时间的坏数据按零时长处理，不出现负数", () => {
    const times = describeSessionTimes({
      live_start_ms: beijingMs("2026-12-13", "20:00:00"),
      observed_until_ms: beijingMs("2026-12-13", "19:00:00"),
      ended: true,
      live_end_ms: beijingMs("2026-12-13", "19:00:00"),
    })
    expect(times.durationMs).toBe(0)
    expect(times.range).toBe("2026-12-13 20:00 – 20:00")
  })

  it("「记录至」只到分钟", () => {
    expect(formatRecordedUntil(beijingMs("2026-12-13", "21:18:48"))).toBe("记录至 21:18")
  })
})

describe("标题与数量", () => {
  it("浏览器标题是「直播标题 · 主播名 · 万象台」", () => {
    expect(sessionPageTitle({ title: "FURIA vs NaVi", streamer_name: "CS-advent" })).toBe(
      "FURIA vs NaVi · CS-advent · 万象台",
    )
  })

  it("时间线的数量在加载中与加载完时说法不同", () => {
    expect(describeTimelineCount(20, undefined)).toBe("已加载 20 条")
    expect(describeTimelineCount(20, 793)).toBe("已加载 20 条，共 793 条")
    expect(describeTimelineCount(793, 793)).toBe("共 793 条")
    expect(describeTimelineCount(12000, 22575735)).toBe("已加载 1.2 万 条，共 2,257.6 万 条")
  })

  it("分区缺失时说明未记录", () => {
    expect(describeRoomAreas(roomChanges[0])).toBe("唱见电台 / 电台")
    expect(describeRoomAreas(roomChanges[1])).toBe("分区未记录")
    expect(describeRoomAreas({ ...roomChanges[0], parent_area: null })).toBe("唱见电台 / —")
  })
})

describe("错误文案", () => {
  it.each([
    { kind: "missing" as const, canRetry: false, title: "找不到这场直播" },
    { kind: "invalid" as const, canRetry: false, title: "这个请求无法完成" },
    { kind: "network" as const, canRetry: true, title: "没能连上归档服务" },
    { kind: "http" as const, canRetry: true, title: "归档服务出了点问题" },
    { kind: "parse" as const, canRetry: true, title: "归档数据读不出来" },
  ])("$kind 给出「$title」，可重试=$canRetry", ({ kind, canRetry, title }) => {
    const copy = describeSessionError(new ApiError(kind, "原始原因", kind === "missing" ? 404 : 500))
    expect(copy.title).toBe(title)
    expect(copy.canRetry).toBe(canRetry)
    // 原始原因保留下来，方便排查
    expect(copy.detail).toBe("原始原因")
  })
})
