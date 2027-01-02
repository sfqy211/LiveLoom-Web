import { renderHook, act } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import {
  clearRecentStreamers,
  recordRecentStreamer,
  useRecentStreamers,
} from "./recent-visits"

describe("recent-visits", () => {
  beforeEach(() => {
    clearRecentStreamers()
  })

  it("按最近访问倒序去重并置顶", () => {
    const { result } = renderHook(() => useRecentStreamers())
    expect(result.current).toEqual([])

    act(() => {
      recordRecentStreamer("100")
      recordRecentStreamer("200")
      recordRecentStreamer("100")
    })
    expect(result.current).toEqual(["100", "200"])
  })

  it("最多保留最近 12 条，并支持一键清空", () => {
    const { result } = renderHook(() => useRecentStreamers())
    act(() => {
      for (let i = 1; i <= 15; i += 1) {
        recordRecentStreamer(String(i))
      }
    })
    expect(result.current).toHaveLength(12)
    expect(result.current[0]).toBe("15")
    expect(result.current[11]).toBe("4")

    act(() => {
      clearRecentStreamers()
    })
    expect(result.current).toEqual([])
  })
})
