import { describe, expect, it } from "vitest"
import { ApiError, SESSION_LIST_LIMIT, type SessionSummary } from "@/lib/api"
import { formatDayLabel } from "@/lib/format"
import {
  describeEmpty,
  describeListError,
  describeSessionWhen,
  groupSessionsByDay,
  hasFilters,
  isAtListLimit,
  normalizeKeyword,
  sessionMetrics,
  sessionTitle,
  sessionWhen,
} from "./presenters"
import {
  beijingMs,
  makeSessions,
  sessionId,
  sessions,
  SUPER_LONG_TITLE,
} from "@/test/fixtures/api-sessions"

/** 夹具之外的特殊场次：只改关心的字段。 */
function session(overrides: Partial<SessionSummary>): SessionSummary {
  return { ...sessions[0], ...overrides }
}

describe("groupSessionsByDay", () => {
  it("groups sessions by their Beijing start day, newest day first", () => {
    const groups = groupSessionsByDay(sessions)

    expect(groups.map((group) => group.day)).toEqual(["2026-12-13", "2026-12-12", "2025-12-31"])
    expect(groups[0].sessions.map((item) => item.session_id)).toEqual([
      sessionId(1),
      sessionId(2),
      sessionId(3),
      sessionId(4),
      sessionId(5),
    ])
    // 跨年那一场在 12 月 31 日晚开播，按开播日期归到 31 日，而不是结束的 1 月 1 日
    expect(groups[2].sessions).toHaveLength(1)
  })

  it("keeps the backend's newest-first order inside a day", () => {
    const [group] = groupSessionsByDay(sessions)

    const starts = group.sessions.map((item) => item.live_start_ms)
    expect([...starts].sort((a, b) => b - a)).toEqual(starts)
  })

  it("merges the same day even when the rows are not adjacent", () => {
    const list = [sessions[5], sessions[0], sessions[6], sessions[1]]

    const groups = groupSessionsByDay(list)

    expect(groups.map((group) => group.day)).toEqual(["2026-12-13", "2026-12-12", "2025-12-31"])
    expect(groups[0].sessions).toHaveLength(2)
  })

  it("returns nothing for an empty list", () => {
    expect(groupSessionsByDay([])).toEqual([])
  })
})

describe("keyword and filter helpers", () => {
  it("normalizes the keyword the same way the backend does", () => {
    expect(normalizeKeyword("  夜航星 ")).toBe("夜航星")
    expect(normalizeKeyword("   ")).toBeUndefined()
    expect(normalizeKeyword("")).toBeUndefined()
  })

  it("knows whether any filter is set", () => {
    expect(hasFilters({})).toBe(false)
    expect(hasFilters({ streamer: "夜航星" })).toBe(true)
    expect(hasFilters({ date: "2026-12-13" })).toBe(true)
  })

  it("falls back to a placeholder when the title is blank", () => {
    expect(sessionTitle(session({ title: "  有标题  " }))).toBe("有标题")
    expect(sessionTitle(session({ title: "   " }))).toBe("未填写标题的直播")
    expect(sessionTitle(session({ title: SUPER_LONG_TITLE }))).toBe(SUPER_LONG_TITLE)
  })
})

describe("session time range", () => {
  it("reads start to end for a finished session on the same day", () => {
    const sameDay = session({
      ended: true,
      live_start_ms: beijingMs("2026-12-13", "18:47:06"),
      live_end_ms: beijingMs("2026-12-13", "20:38:48"),
    })

    expect(sessionWhen(sameDay)).toEqual({
      kind: "ended",
      startMs: beijingMs("2026-12-13", "18:47:06"),
      endMs: beijingMs("2026-12-13", "20:38:48"),
      endDay: "same",
    })
    expect(describeSessionWhen(sameDay)).toBe("18:47 → 20:38")
  })

  it("says the end is on the next day when a stream crosses midnight", () => {
    const pastMidnight = session({
      ended: true,
      live_start_ms: beijingMs("2026-12-12", "23:40:00"),
      live_end_ms: beijingMs("2026-12-13", "00:38:48"),
    })

    expect(describeSessionWhen(pastMidnight)).toBe("23:40 → 次日 00:38")
    const when = sessionWhen(pastMidnight)
    expect(when.kind === "ended" && when.endDay).toBe("next")
  })

  it("spells out both dates when a session spans several days", () => {
    const long = session({
      ended: true,
      live_start_ms: beijingMs("2026-12-10", "20:00:00"),
      live_end_ms: beijingMs("2026-12-13", "12:00:00"),
    })

    expect(describeSessionWhen(long)).toBe(
      `${formatDayLabel("2026-12-10")} 20:00 → ${formatDayLabel("2026-12-13")} 12:00`,
    )
    const when = sessionWhen(long)
    expect(when.kind === "ended" && when.endDay).toBe("other")
  })

  it("says recorded-until instead of an end time while a stream is live", () => {
    const live = session({
      ended: false,
      live_start_ms: beijingMs("2026-12-13", "12:45:36"),
      // 归档终点是最晚一条事件时间 +1ms：显示时不应该被进位成下一分钟
      observed_until_ms: beijingMs("2026-12-13", "21:18:48") + 1,
      live_end_ms: null,
    })

    expect(describeSessionWhen(live)).toBe("12:45 → 记录至 21:18")
  })

  it("never shows a recorded-until earlier than the start", () => {
    const fresh = session({
      ended: false,
      live_start_ms: beijingMs("2026-12-13", "12:45:36"),
      observed_until_ms: beijingMs("2026-12-13", "12:45:36"),
    })

    expect(describeSessionWhen(fresh)).toBe("12:45 → 记录至 12:45")
  })

  it("shows only the start when the end time is missing or impossible", () => {
    const missing = session({ ended: true, live_end_ms: null })
    expect(sessionWhen(missing)).toEqual({ kind: "start", startMs: missing.live_start_ms })
    expect(describeSessionWhen(missing)).toBe("18:47 开播")

    const impossible = session({
      ended: true,
      live_end_ms: beijingMs("2026-12-13", "18:00:00"),
    })
    expect(sessionWhen(impossible).kind).toBe("start")
  })
})

describe("session metrics", () => {
  it("always shows the event count", () => {
    expect(sessionMetrics(session({ event_count: 0, watched: null, likes: null }))).toEqual(["0 条事件"])
  })

  it("hides watched and likes that were never captured", () => {
    expect(sessionMetrics(session({ event_count: 865, watched: null, likes: null }))).toEqual(["865 条事件"])
    expect(sessionMetrics(session({ event_count: 4, watched: 248, likes: null }))).toEqual([
      "4 条事件",
      "观看 248",
    ])
  })

  it("shows a real zero and compacts large numbers", () => {
    expect(sessionMetrics(session({ event_count: 35, watched: 4626, likes: 0 }))).toEqual([
      "35 条事件",
      "观看 4,626",
      "点赞 0",
    ])
    expect(sessionMetrics(session({ event_count: 793, watched: 617409, likes: 1457113 }))).toEqual([
      "793 条事件",
      "观看 61.7 万",
      "点赞 145.7 万",
    ])
  })
})

describe("list limit", () => {
  it("flags a result that reached the cap and nothing below it", () => {
    expect(isAtListLimit(makeSessions(SESSION_LIST_LIMIT))).toBe(true)
    expect(isAtListLimit(makeSessions(SESSION_LIST_LIMIT - 1))).toBe(false)
    expect(isAtListLimit([])).toBe(false)
  })
})

describe("describeEmpty", () => {
  it("explains that nothing is archived yet when there are no filters", () => {
    expect(describeEmpty({})).toBe("有主播开播并且被录下来之后，这里会按开播日期列出每一场。")
  })

  it("repeats the filters that produced no match", () => {
    expect(describeEmpty({ streamer: "夜航星" })).toMatch(/^没有找到名字里带「夜航星」的场次。/)
    expect(describeEmpty({ date: "2026-12-12" })).toMatch(
      /^没有找到开播日期是 .+（2026-12-12）的场次。/,
    )
    expect(describeEmpty({ streamer: "夜航星", date: "2026-12-12" })).toMatch(
      /^没有找到名字里带「夜航星」、开播日期是 .+（2026-12-12）的场次。可以换个条件再试，或者清除筛选查看全部。$/,
    )
  })
})

describe("describeListError", () => {
  const error = (kind: ApiError["kind"], status = 0) => new ApiError(kind, "dev detail", status)

  it("treats gateway and availability failures as temporary and worth retrying", () => {
    for (const status of [502, 503, 504]) {
      const copy = describeListError(error("http", status))
      expect(copy.title, String(status)).toBe("归档服务暂时不可用")
      expect(copy.description, String(status)).toContain(`HTTP ${status}`)
      expect(copy.description, String(status)).toContain("重试")
    }
  })

  it("names the status for any other server error", () => {
    const copy = describeListError(error("http", 500))
    expect(copy.title).toBe("归档服务出了点问题")
    expect(copy.description).toContain("HTTP 500")
  })

  it("blames the connection, not the visitor, when the fetch fails", () => {
    const copy = describeListError(error("network"))
    expect(copy.title).toBe("连不上归档服务")
    expect(copy.description).toContain("检查网络")
  })

  it("offers a way out when the filters were rejected", () => {
    const copy = describeListError(error("invalid", 422))
    expect(copy.title).toBe("筛选条件没有被接受")
    expect(copy.description).toContain("清除筛选")
  })

  it("does not leak developer details into visitor-facing copy", () => {
    for (const kind of ["missing", "parse"] as const) {
      expect(JSON.stringify(describeListError(error(kind, 200)))).not.toContain("dev detail")
    }
  })

  it("covers every kind with its own title", () => {
    const titles = (["network", "http", "invalid", "missing", "parse"] as const).map(
      (kind) => describeListError(error(kind, 404)).title,
    )
    expect(new Set(titles).size).toBe(titles.length)
  })
})
