import { describe, expect, it } from "vitest"
import { parseSearch, stringifySearch } from "./search-params"

describe("parseSearch", () => {
  it("读回来是纯字符串，不带引号", () => {
    expect(parseSearch("?q=5050&uid=433351")).toEqual({ q: "5050", uid: "433351" })
  })

  it("中文和中划线原样还原", () => {
    expect(parseSearch("?streamer=%E5%A4%9C%E8%88%AA%E6%98%9F&date=2026-12-13")).toEqual({
      streamer: "夜航星",
      date: "2026-12-13",
    })
  })

  it("空串和没有 search 都返回空对象", () => {
    expect(parseSearch("")).toEqual({})
    expect(parseSearch("?")).toEqual({})
  })
})

describe("stringifySearch", () => {
  it("数字样子的字符串不会变成带引号的 JSON", () => {
    // 路由默认的 JSON 序列化会写成 ?q="5050"，引号会进地址栏
    expect(stringifySearch({ q: "5050" })).toBe("?q=5050")
    expect(stringifySearch({ uid: "433351" })).toBe("?uid=433351")
  })

  it("中文按 URL 编码，路径里读得回来", () => {
    expect(stringifySearch({ streamer: "夜航星" })).toBe("?streamer=%E5%A4%9C%E8%88%AA%E6%98%9F")
  })

  it("空值不进地址栏", () => {
    expect(stringifySearch({ q: undefined, uid: "42" })).toBe("?uid=42")
    expect(stringifySearch({ q: undefined })).toBe("")
    expect(stringifySearch({})).toBe("")
  })

  it("读写是一对", () => {
    const search = { q: "5050", uid: "433351", date: "2026-12-13" }
    expect(parseSearch(stringifySearch(search))).toEqual(search)
  })
})
