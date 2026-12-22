import { describe, expect, it } from "vitest"
import { makeEvent } from "@/test/fixtures/events"
import { readingBlocks } from "./readingBlocks"

const song = { start_ms: 10_000, end_ms: 70_000, singing_ms: 55_000, needs_review: false }
const messages = [9, 10, 10, 69, 70, 71].map((timestamp, i) => makeEvent({ id: String(i), timestamp }))
const captions = [
  { start_ms: 10_000, end_ms: 68_000, text: "歌词", source: "asr" },
  { start_ms: 68_000, end_ms: 72_000, text: "跨界说话", source: "asr" },
]

describe("阅读时间块", () => {
  it("同秒多条弹幕与字幕各显示一次", () => {
    const rows = readingBlocks(0, 80_000, messages, captions, [], [song], new Set())
    expect(rows.flatMap(row => row.events)).toEqual(messages)
    expect(rows.flatMap(row => row.captions)).toEqual(captions)
    expect(rows.find(row => row.header)?.events).toEqual(messages.slice(1, 3))
  })

  it("折叠保留恰好落在结束时刻的弹幕及跨界字幕", () => {
    const rows = readingBlocks(0, 80_000, messages, captions, [], [song], new Set([song.start_ms]))
    expect(rows.flatMap(row => row.events)).toEqual([messages[0], ...messages.slice(4)])
    expect(rows.flatMap(row => row.captions)).toEqual([captions[1]])
    expect(rows.filter(row => row.header)).toHaveLength(1)
  })

  it("从间奏中间开始读取，恢复跨页标题和字幕", () => {
    const rows = readingBlocks(20_000, 67_000, [], captions, [], [song], new Set())
    expect(rows[0].header).toBe(true)
    expect(rows[0].captions).toEqual([captions[0]])
  })
})
