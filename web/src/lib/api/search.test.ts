import { describe, expect, it } from "vitest"
import {
  parseSessionId,
  parseStreamerUid,
  sessionSearchSchema,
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
