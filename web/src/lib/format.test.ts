import { describe, expect, it } from "vitest"
import { formatCount, formatDayLabel, formatDuration, fromDateInput, toDateInput } from "./format"

describe("formatCount", () => {
  it("keeps small numbers exact with thousands separators", () => {
    expect(formatCount(865)).toBe("865")
    expect(formatCount(9_865)).toBe("9,865")
  })

  it("compacts into 万 and 亿, keeping thousands grouping", () => {
    expect(formatCount(22_575_735)).toBe("2,257.6 万")
    expect(formatCount(1_457_113)).toBe("145.7 万")
    expect(formatCount(120_000_000)).toBe("1.2 亿")
  })

  it("does not invent a value for non-finite input", () => {
    expect(formatCount(Number.NaN)).toBe("—")
  })
})

describe("formatDuration", () => {
  it("reads naturally at every scale", () => {
    expect(formatDuration(20_000)).toBe("不足 1 分钟")
    expect(formatDuration(42 * 60_000)).toBe("42 分钟")
    expect(formatDuration(3 * 3_600_000 + 14 * 60_000)).toBe("3 小时 14 分")
    expect(formatDuration(2 * 3_600_000)).toBe("2 小时")
  })
})

describe("formatDayLabel", () => {
  it("names today, yesterday and other days in Beijing time", () => {
    expect(formatDayLabel("2026-12-13", "2026-12-13")).toBe("今天")
    expect(formatDayLabel("2026-12-12", "2026-12-13")).toBe("昨天")
    expect(formatDayLabel("2026-12-10", "2026-12-13")).toBe("12月10日 周四")
    expect(formatDayLabel("2025-12-31", "2026-12-13")).toBe("2025年12月31日 周三")
  })

  it("passes through values it cannot parse", () => {
    expect(formatDayLabel("soon", "2026-12-13")).toBe("soon")
  })
})

describe("date input conversion", () => {
  it("round-trips a calendar day", () => {
    const date = fromDateInput("2026-02-09")
    expect(date).toBeDefined()
    expect(toDateInput(date!)).toBe("2026-02-09")
  })

  it("rejects malformed days instead of letting Date carry them over", () => {
    expect(fromDateInput("2026-13-01")).toBeUndefined()
    expect(fromDateInput("2026-02-30")).toBeUndefined()
    expect(fromDateInput(undefined)).toBeUndefined()
  })
})
