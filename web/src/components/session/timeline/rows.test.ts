import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { beijingSeconds, makeEvent } from "@/test/fixtures/events"
import { buildTimelineRows, systemMarkerDetail, systemMarkerLabel } from "./rows"

const ORIGINAL_TZ = process.env.TZ

// 把运行环境切到北京的「另一侧」。开发机多半就在北京时间下，本地时间和北京时间一样，
// 那样按本地时间实现的错误逻辑也能蒙混过关；换成洛杉矶就能把它揪出来。
beforeAll(() => {
  process.env.TZ = "America/Los_Angeles"
})

afterAll(() => {
  if (ORIGINAL_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ORIGINAL_TZ
})

const at = (day: number, hour: number, minute = 0, second = 0) => beijingSeconds(2026, 12, day, hour, minute, second)

describe("buildTimelineRows", () => {
  it("空输入得到空结果", () => {
    expect(buildTimelineRows([])).toEqual([])
  })

  it("先确认本地时间确实不是北京时间，否则下面关于时区的断言没有意义", () => {
    const localHour = new Date(at(13, 20) * 1000).getHours()
    expect(localHour).not.toBe(20)
  })

  it("单日只有开头一行日期，不插多余的分隔", () => {
    const rows = buildTimelineRows([
      makeEvent({ id: "a", timestamp: at(13, 20, 37, 39) }),
      makeEvent({ id: "b", timestamp: at(13, 20, 37, 40) }),
      makeEvent({ id: "c", timestamp: at(13, 23, 59, 59) }),
    ])
    expect(rows.map((row) => row.kind)).toEqual(["day", "event", "event", "event"])
    expect(rows[0]).toMatchObject({ kind: "day", day: "2026-12-13", label: "2026-12-13 周日", key: "day:2026-12-13" })
  })

  it("跨过北京时间零点时插入日期分隔", () => {
    const rows = buildTimelineRows([
      makeEvent({ id: "a", timestamp: at(13, 23, 59, 59) }),
      makeEvent({ id: "b", timestamp: at(14, 0, 0, 0) }),
      makeEvent({ id: "c", timestamp: at(14, 0, 0, 1) }),
    ])
    expect(rows.map((row) => row.kind)).toEqual(["day", "event", "day", "event", "event"])
    expect(rows[2]).toMatchObject({ kind: "day", day: "2026-12-14", label: "2026-12-14 周一" })
  })

  it("按 id 去重并保留首次出现的那条", () => {
    const rows = buildTimelineRows([
      makeEvent({ id: "same", content: "第一次", timestamp: at(13, 1) }),
      makeEvent({ id: "other", content: "另一条", timestamp: at(13, 2) }),
      makeEvent({ id: "same", content: "第二次", timestamp: at(13, 3) }),
    ])
    const events = rows.flatMap((row) => (row.kind === "event" ? [row.event.content] : []))
    expect(events).toEqual(["第一次", "另一条"])
  })

  it("id 为空的事件没法判断重复，照常保留", () => {
    const rows = buildTimelineRows([
      makeEvent({ id: "", content: "一" }),
      makeEvent({ id: "", content: "二" }),
      makeEvent({ content: "三" }),
    ])
    const events = rows.flatMap((row) => (row.kind === "event" ? [row] : []))
    expect(events.map((row) => row.event.content)).toEqual(["一", "二", "三"])
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
  })

  it("输入乱序时按时间排好再切日期", () => {
    const rows = buildTimelineRows([
      makeEvent({ id: "late", timestamp: at(14, 0, 0, 1) }),
      makeEvent({ id: "early", timestamp: at(13, 23, 59, 59) }),
    ])
    expect(rows.map((row) => row.kind)).toEqual(["day", "event", "day", "event"])
    expect(rows[1]).toMatchObject({ kind: "event", event: { id: "early" } })
  })

  it("所有行的 key 互不相同，日期行与事件行也不会撞", () => {
    const rows = buildTimelineRows([
      makeEvent({ id: "day:2026-12-13", timestamp: at(13, 1) }),
      makeEvent({ id: "x", timestamp: at(14, 1) }),
    ])
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
  })
})

describe("系统事件的标记", () => {
  it("三种场次边界事件有标记文案，其余事件没有", () => {
    expect(systemMarkerLabel("live")).toBe("开播")
    expect(systemMarkerLabel("preparing")).toBe("下播")
    expect(systemMarkerLabel("liveCutoff")).toBe("直播被切断")
    expect(systemMarkerLabel("danmaku")).toBeNull()
    expect(systemMarkerLabel("gift")).toBeNull()
    expect(systemMarkerLabel("entry")).toBeNull()
  })

  it("只有被切断的事件带补充说明，占位文案不算", () => {
    expect(systemMarkerDetail(makeEvent({ type: "liveCutoff", content: "直播涉及违规内容" }))).toBe(
      "直播涉及违规内容",
    )
    expect(systemMarkerDetail(makeEvent({ type: "liveCutoff", content: "直播被切断" }))).toBeNull()
    expect(systemMarkerDetail(makeEvent({ type: "live", content: "开播了" }))).toBeNull()
    expect(systemMarkerDetail(makeEvent({ type: "preparing", content: "下播了" }))).toBeNull()
  })
})
