import { describe, expect, it } from "vitest"
import {
  parseSessionId,
  parseStreamerUid,
  scheduleSearchSchema,
  sessionSearchSchema,
  songbookSearchSchema,
  streamersSearchSchema,
} from "."

describe("streamersSearchSchema", () => {
  it("保留关键词与归属筛选，空白的值等于没填", () => {
    expect(streamersSearchSchema.parse({ q: "夜航", org: "星海社", division: "歌势" })).toEqual({
      q: "夜航",
      org: "星海社",
      division: "歌势",
    })
    expect(streamersSearchSchema.parse({ q: "   " })).toEqual({})
    expect(streamersSearchSchema.parse({})).toEqual({})
  })

  it("只接受 unclassified 作为 scope，其余值被丢掉", () => {
    expect(streamersSearchSchema.parse({ scope: "unclassified" })).toEqual({ scope: "unclassified" })
    expect(streamersSearchSchema.parse({ scope: "whatever" })).toEqual({})
  })

  it("trim 关键词但保留大小写", () => {
    expect(streamersSearchSchema.parse({ q: "  EdmundDZhang " })).toEqual({ q: "EdmundDZhang" })
  })

  it("search 整个不是对象时退回空条件", () => {
    expect(streamersSearchSchema.parse(null)).toEqual({})
    expect(streamersSearchSchema.parse(["x"])).toEqual({})
  })
})

describe("parseStreamerUid", () => {
  it("只接受纯数字 UID", () => {
    expect(parseStreamerUid("433351")).toBe("433351")
    expect(parseStreamerUid("abc")).toBeNull()
    expect(parseStreamerUid("433351x")).toBeNull()
    expect(parseStreamerUid("")).toBeNull()
  })
})

describe("sessionSearchSchema", () => {
  it("accepts a known category", () => {
    for (const category of ["chat", "gift", "activity"] as const) {
      expect(sessionSearchSchema.parse({ category })).toEqual({ category })
    }
    expect(sessionSearchSchema.parse({})).toEqual({})
  })

  it("drops an unknown or mis-typed category instead of throwing", () => {
    for (const search of [{ category: "nope" }, { category: "CHAT" }, { category: 5 }, { category: null }, { category: ["chat"] }, null, "chat"]) {
      expect(() => sessionSearchSchema.parse(search), JSON.stringify(search)).not.toThrow()
      expect(sessionSearchSchema.parse(search), JSON.stringify(search)).toEqual({})
    }
  })
})

describe("sessionSearchSchema · at", () => {
  it("把链接里的毫秒字符串读成非负整数", () => {
    expect(sessionSearchSchema.parse({ at: "1797158826000" })).toEqual({ at: 1797158826000 })
    expect(sessionSearchSchema.parse({ at: "0" })).toEqual({ at: 0 })
    // 路由默认的 JSON 解析可能已经把它变成数字
    expect(sessionSearchSchema.parse({ at: 1797158826000 })).toEqual({ at: 1797158826000 })
    expect(sessionSearchSchema.parse({ category: "gift", at: "123" })).toEqual({ category: "gift", at: 123 })
  })

  it("负数、小数、非数字与超范围一律丢弃，不抛错", () => {
    for (const at of ["-5", "12.5", "abc", "", " ", "1e400", "0x10", null, ["1"], {}]) {
      const search = { at }
      expect(() => sessionSearchSchema.parse(search), JSON.stringify(search)).not.toThrow()
      expect(sessionSearchSchema.parse(search), JSON.stringify(search)).toEqual({})
    }
  })

  it("at 与 category 互不影响：坏掉的 at 不带走分类", () => {
    expect(sessionSearchSchema.parse({ category: "gift", at: "-1" })).toEqual({ category: "gift" })
  })
})

describe("songbookSearchSchema", () => {
  it("保留搜索词、排序与选中的歌曲", () => {
    const song = "10000000-0000-4000-8000-000000000001"
    expect(songbookSearchSchema.parse({ q: " 夜曲 ", sort: "recent", song })).toEqual({ q: "夜曲", sort: "recent", song })
    expect(songbookSearchSchema.parse({})).toEqual({})
  })

  it("空白的搜索词等于没填；超过 100 字符的丢弃", () => {
    expect(songbookSearchSchema.parse({ q: "   " })).toEqual({})
    expect(songbookSearchSchema.parse({ q: "x".repeat(100) })?.q).toHaveLength(100)
    expect(songbookSearchSchema.parse({ q: "x".repeat(101) })).toEqual({})
  })

  it("非法排序、非法 UUID 都被丢弃而不是抛错", () => {
    for (const search of [{ sort: "popular" }, { sort: 3 }, { song: "not-a-uuid" }, { song: 12 }, { song: null }, null, "x"]) {
      expect(() => songbookSearchSchema.parse(search), JSON.stringify(search)).not.toThrow()
      expect(songbookSearchSchema.parse(search), JSON.stringify(search)).toEqual({})
    }
  })
})

describe("scheduleSearchSchema", () => {
  it("保留合法的月份与日期", () => {
    expect(scheduleSearchSchema.parse({ month: "2026-12", day: "2026-12-13" })).toEqual({ month: "2026-12", day: "2026-12-13" })
    expect(scheduleSearchSchema.parse({})).toEqual({})
  })

  it("13 月、2 位月份、不存在的日期都被丢弃，不抛错", () => {
    for (const search of [{ month: "2026-13" }, { month: "2026-1" }, { month: "202612" }, { month: 202612 }, { day: "2026-02-30" }, { day: "2026-13-01" }, { month: null }, null, 5]) {
      expect(() => scheduleSearchSchema.parse(search), JSON.stringify(search)).not.toThrow()
      expect(scheduleSearchSchema.parse(search), JSON.stringify(search)).toEqual({})
    }
  })

  it("月份和日期各自独立校验", () => {
    expect(scheduleSearchSchema.parse({ month: "bad", day: "2026-12-13" })).toEqual({ day: "2026-12-13" })
  })
})

describe("parseSessionId", () => {
  it("accepts archive ids, which are UUID v5", () => {
    expect(parseSessionId("d4369581-9460-5a93-a9e8-01a0b93166e8")).toBe("d4369581-9460-5a93-a9e8-01a0b93166e8")
  })

  it("normalizes letter case", () => {
    expect(parseSessionId("D4369581-9460-5A93-A9E8-01A0B93166E8")).toBe("d4369581-9460-5a93-a9e8-01a0b93166e8")
  })

  it("returns null for anything that is not a UUID", () => {
    for (const value of [
      "",
      "not-a-uuid",
      "d436958194605a93a9e801a0b93166e8",
      "d4369581-9460-5a93-a9e8-01a0b93166e",
      "d4369581-9460-5a93-a9e8-01a0b93166e88",
      "d4369581-9460-5a93-a9e8-01a0b93166eg",
      "d4369581_9460_5a93_a9e8_01a0b93166e8",
      "{d4369581-9460-5a93-a9e8-01a0b93166e8}",
      "urn:uuid:d4369581-9460-5a93-a9e8-01a0b93166e8",
      " d4369581-9460-5a93-a9e8-01a0b93166e8",
      "d4369581-9460-5a93-a9e8-01a0b93166e8/events",
      "../../etc/passwd",
    ]) {
      expect(parseSessionId(value), value).toBeNull()
    }
  })
})
