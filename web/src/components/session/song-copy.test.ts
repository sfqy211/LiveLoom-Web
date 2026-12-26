import { describe, expect, it } from "vitest"
import { IDENTIFICATIONS } from "@/test/fixtures/api-songbook"
import { describeSong, identifiedTitle, songName, songNeedsReview, songTitle } from "./song-copy"

describe("describeSong · 有识别歌名", () => {
  it("自动识别与人工确认显示「歌名 · 歌手」，不带待确认", () => {
    for (const status of ["auto", "confirmed"] as const) {
      const label = describeSong({
        title_guess: "猜的歌名", performance_type: "live_cover", needs_review: true,
        identification: IDENTIFICATIONS[status],
      })
      expect(label).toEqual({ title: "夜曲", artist: "周杰伦", type: "翻唱", review: false })
    }
  })

  it("review 状态标「待确认」，歌名取得分最高的候选", () => {
    const label = describeSong({
      performance_type: "sing_along", needs_review: false, identification: IDENTIFICATIONS.review,
    })
    expect(label).toEqual({ title: "晴天", artist: "周杰伦", type: "跟唱", review: true })
  })

  it("none / rejected / pending 没有歌名，退回录制端的猜测与旧标记", () => {
    for (const status of ["none", "rejected", "pending"] as const) {
      const label = describeSong({
        title_guess: "猜的歌名", performance_type: "live_cover", needs_review: true,
        identification: IDENTIFICATIONS[status],
      })
      expect(label.title).toBe("猜的歌名")
      expect(label.artist).toBeUndefined()
      expect(label.review).toBe(true)
    }
  })

  it("歌手缺失时只有歌名", () => {
    expect(identifiedTitle({ needs_review: false, identification: { ...IDENTIFICATIONS.auto, artist: null } })).toBe("夜曲")
    expect(describeSong({ needs_review: false, identification: { ...IDENTIFICATIONS.auto, artist: null } }).artist).toBeUndefined()
  })
})

describe("describeSong · 没有识别结果", () => {
  it("沿用旧的 title_guess /「演唱片段」逻辑", () => {
    expect(songTitle({ title_guess: "猜的歌名", needs_review: false })).toBe("猜的歌名")
    expect(songTitle({ needs_review: false })).toBe("演唱片段")
    expect(songTitle({ title_guess: "", needs_review: false })).toBe("演唱片段")
  })

  it("没有歌名但有报幕时写「报幕：《…》」；有识别歌名时以识别为准", () => {
    expect(songTitle({ needs_review: false, announced_title: "夜曲" })).toBe("报幕：《夜曲》")
    expect(songTitle({ needs_review: false, announced_title: "  " })).toBe("演唱片段")
    expect(songTitle({ needs_review: false, announced_title: "晴天", identification: IDENTIFICATIONS.auto })).toBe("夜曲")
  })

  it("待确认跟着录制端的 needs_review", () => {
    expect(songNeedsReview({ needs_review: true })).toBe(true)
    expect(songNeedsReview({ needs_review: false })).toBe(false)
  })

  it("不认识的演唱类型不显示", () => {
    expect(describeSong({ performance_type: "unknown", needs_review: false }).type).toBeUndefined()
    expect(describeSong({ needs_review: false }).type).toBeUndefined()
  })
})

describe("songName", () => {
  it("一行写完：歌名 · 歌手 · 翻唱 · 待确认", () => {
    expect(songName({ performance_type: "live_cover", needs_review: false, identification: IDENTIFICATIONS.review }))
      .toBe("晴天 · 周杰伦 · 翻唱 · 待确认")
    expect(songName({ performance_type: "instrumental", needs_review: true, title_guess: "间奏" }))
      .toBe("间奏 · 伴奏 · 待确认")
    expect(songName({ needs_review: false })).toBe("演唱片段")
  })
})
