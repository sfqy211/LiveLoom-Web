import { describe, expect, it } from "vitest"
import { directorySearchSchema, parseSessionId, sessionSearchSchema } from "."

describe("directorySearchSchema", () => {
  it("accepts a keyword and a real calendar day", () => {
    expect(directorySearchSchema.parse({ streamer: "小椰", date: "2026-12-12" })).toEqual({
      streamer: "小椰",
      date: "2026-12-12",
    })
    // 闰日是真的存在的日期
    expect(directorySearchSchema.parse({ date: "2028-02-29" })).toEqual({ date: "2028-02-29" })
    // 首尾空白在校验前就去掉了
    expect(directorySearchSchema.parse({ date: " 2026-12-13 " })).toEqual({ date: "2026-12-13" })
  })

  it("returns no filters for an empty or absent search", () => {
    expect(directorySearchSchema.parse({})).toEqual({})
    expect(directorySearchSchema.parse({ streamer: undefined, date: undefined })).toEqual({})
  })

  it("drops a day that is not a real date instead of throwing", () => {
    for (const date of ["2026-02-30", "2026-13-01", "2026-00-10", "2026-12-00", "2027-02-29", "2026-12", "2026-12-13-1", "2026 12 13", "soon", ""]) {
      expect(directorySearchSchema.parse({ date }), date).toEqual({})
    }
    // 日期坏了，主播关键词照常保留
    expect(directorySearchSchema.parse({ streamer: "夜航星", date: "2026-02-30" })).toEqual({ streamer: "夜航星" })
  })

  it("drops a keyword that is blank or not a scalar", () => {
    expect(directorySearchSchema.parse({ streamer: "    " })).toEqual({})
    expect(directorySearchSchema.parse({ streamer: "" })).toEqual({})
    expect(directorySearchSchema.parse({ streamer: null })).toEqual({})
    expect(directorySearchSchema.parse({ streamer: ["夜航星"] })).toEqual({})
    expect(directorySearchSchema.parse({ streamer: { name: "夜航星" } })).toEqual({})
  })

  it("trims the keyword and keeps its letter case", () => {
    // 后端对主播名做不区分大小写的子串匹配，大小写留给用户自己看
    expect(directorySearchSchema.parse({ streamer: "  EdmundDZhang " })).toEqual({ streamer: "EdmundDZhang" })
  })

  it("reads numbers and booleans back as strings", () => {
    // 路由默认用 JSON.parse 读 search：按 UID 搜的时候 ?streamer=433351 会变成 number
    expect(directorySearchSchema.parse({ streamer: 433351 })).toEqual({ streamer: "433351" })
    expect(directorySearchSchema.parse({ streamer: true })).toEqual({ streamer: "true" })
    expect(directorySearchSchema.parse({ date: 20261213 })).toEqual({})
  })

  it("never throws, whatever the URL contains", () => {
    for (const search of [null, undefined, "streamer=x", 42, [], [["streamer", "x"]], { streamer: () => "x" }, Symbol("x")]) {
      expect(() => directorySearchSchema.parse(search), String(search)).not.toThrow()
    }
    expect(directorySearchSchema.parse(null)).toEqual({})
    expect(directorySearchSchema.parse([])).toEqual({})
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
