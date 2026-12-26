import { describe, expect, it } from "vitest"
import { ApiError } from "@/lib/api"
import {
  describeLibraryError,
  describeLookupError,
  describeMatchError,
  describeMatchSuccess,
  describeRescanError,
  describeRescanResult,
  formatScore,
  lyricsPreview,
  parseAliases,
  toLibrarySongInput,
  validateLibrarySong,
  validateRescan,
} from "./songbook-copy"

const LYRICS = "一".repeat(20)

const FORM = { title: " 夜曲 ", artist: "周杰伦", language: "zh", aliases: "夜曲（Live）\nYe Qu", lyrics: LYRICS }

describe("曲库表单", () => {
  it("别名一行一个：去空白、去空行、去重", () => {
    expect(parseAliases(" 夜曲（Live） \r\n\r\nYe Qu\n夜曲（Live）")).toEqual(["夜曲（Live）", "Ye Qu"])
    expect(parseAliases("")).toEqual([])
  })

  it("合格的表单没有问题，拼成请求体时去掉首尾空白；没选歌词候选就是手工录入", () => {
    expect(validateLibrarySong(FORM)).toEqual({})
    expect(toLibrarySongInput(FORM)).toEqual({
      title: "夜曲", artist: "周杰伦", lyrics: LYRICS, source: "manual", language: "zh", aliases: ["夜曲（Live）", "Ye Qu"],
    })
    expect(toLibrarySongInput(FORM)).not.toHaveProperty("source_key")
  })

  it("没填的可选字段不出现在请求体里；选中歌词候选后带上来源", () => {
    const body = toLibrarySongInput({ ...FORM, language: "  ", aliases: "\n" }, { source: "qq", source_key: "k:1" })
    expect(body).toEqual({ title: "夜曲", artist: "周杰伦", lyrics: LYRICS, source: "qq", source_key: "k:1" })
    expect(body).not.toHaveProperty("language")
    expect(body).not.toHaveProperty("aliases")
  })

  it("逐项校验：歌名、歌手、语种、别名、歌词", () => {
    expect(validateLibrarySong({ ...FORM, title: "   " }).title).toBe("请填写歌名。")
    expect(validateLibrarySong({ ...FORM, title: "x".repeat(201) }).title).toContain("最多 200")
    expect(validateLibrarySong({ ...FORM, title: "x".repeat(200) }).title).toBeUndefined()
    expect(validateLibrarySong({ ...FORM, artist: "x".repeat(201) }).artist).toContain("最多 200")
    expect(validateLibrarySong({ ...FORM, language: "x".repeat(17) }).language).toContain("最多 16")
    expect(validateLibrarySong({ ...FORM, aliases: Array.from({ length: 21 }, (_, i) => `别名${i}`).join("\n") }).aliases).toBe("别名最多 20 个。")
    expect(validateLibrarySong({ ...FORM, aliases: "x".repeat(201) }).aliases).toContain("每个别名最多 200")
    expect(validateLibrarySong({ ...FORM, lyrics: "太短" }).lyrics).toContain("至少 20")
    expect(validateLibrarySong({ ...FORM, lyrics: `  ${LYRICS}  ` }).lyrics).toBeUndefined()
    expect(validateLibrarySong({ ...FORM, lyrics: "x".repeat(50_001) }).lyrics).toContain("最多 50000")
  })

  it("得分与歌词预览", () => {
    expect(formatScore(0.61)).toBe("61%")
    expect(formatScore(1)).toBe("100%")
    expect(formatScore(0)).toBe("0%")
    expect(formatScore(87.5)).toBe("87.5")
    expect(formatScore(Number.NaN)).toBe("—")
    expect(lyricsPreview("[00:01.00]第一行\n[00:02.00]第二行")).toBe("[00:01.00]第一行 [00:02.00]第二行")
    expect(lyricsPreview("长".repeat(200))).toHaveLength(121)
  })
})

describe("管理面板的错误文案", () => {
  const error = (status: number, reason?: string) =>
    new ApiError(status === 404 ? "missing" : status === 422 ? "invalid" : "http", `x：${reason ?? ""}`, status, { reason })

  it("曲库：重复、不存在、字段不合规、未登录各有说法", () => {
    expect(describeLibraryError(error(409, "song already exists"))).toContain("曲库里已有这首歌")
    expect(describeLibraryError(error(404, "unknown song"))).toContain("不在曲库里")
    expect(describeLibraryError(error(422, "invalid lyrics"))).toContain("歌词不符合要求")
    expect(describeLibraryError(error(422, "whatever"))).toContain("不符合要求")
    expect(describeLibraryError(error(403))).toContain("重新登录")
    expect(describeLibraryError(new ApiError("network", "", 0))).toContain("没能连上归档服务")
    expect(describeLibraryError(error(500))).toContain("HTTP 500")
  })

  it("歌词源：上游不可用、来源未启用、参数不全", () => {
    expect(describeLookupError(error(502, "lyric provider unavailable"))).toContain("歌词源暂时不可用")
    expect(describeLookupError(error(422, "provider disabled"))).toContain("没有启用")
    expect(describeLookupError(error(422, "invalid lookup"))).toContain("请先填写歌名")
    expect(describeLookupError(new ApiError("network", "", 0))).toContain("歌词源")
  })

  it("复核：没有候选可确认、歌曲不存在", () => {
    expect(describeMatchError(error(409, "no candidate to confirm"))).toContain("没有可确认的候选")
    expect(describeMatchError(error(404, "unknown song"))).toContain("不在曲库里")
    expect(describeMatchError(error(404))).toContain("已经不在了")
    expect(describeMatchError(error(500))).toContain("HTTP 500")
  })

  it("重扫：范围无效、场次不存在", () => {
    expect(describeRescanError(error(422))).toContain("范围无效")
    expect(describeRescanError(error(404))).toContain("不存在")
    expect(describeRescanError(new ApiError("parse", "", 200))).toContain("重新识别没有完成")
  })
})

describe("重新识别", () => {
  it("范围不同，要填的东西不同", () => {
    expect(validateRescan("all", "")).toBeUndefined()
    expect(validateRescan("session", "")).toBe("请填写场次 ID。")
    expect(validateRescan("streamer", "")).toBe("请填写主播 UID。")
    expect(validateRescan("session", "not-a-uuid")).toContain("UUID")
    expect(validateRescan("session", "D4369581-9460-5A93-A9E8-01A0B93166E8")).toBeUndefined()
    expect(validateRescan("streamer", "433351x")).toContain("纯数字")
    expect(validateRescan("streamer", " 433351 ")).toBeUndefined()
  })

  it("结果的一句话：有剩余和没有剩余说法不同", () => {
    expect(describeRescanResult({ queued: 120, processed: 120, remaining: 0 })).toBe("已加入队列 120 段，已处理 120 段，全部处理完毕。")
    expect(describeRescanResult({ queued: 300, processed: 40, remaining: 260 })).toBe("已加入队列 300 段，已处理 40 段，剩余 260 段稍后由后台处理。")
  })

  it("复核成功的提示", () => {
    const id = { title: "夜曲", artist: "周杰伦" }
    expect(describeMatchSuccess({ action: "confirm" }, id)).toBe("已确认《夜曲》")
    expect(describeMatchSuccess({ action: "correct", library_song_id: "x" }, id)).toBe("已纠正为《夜曲》")
    expect(describeMatchSuccess({ action: "reject" }, id)).toBe("已标记为「都不是」")
    expect(describeMatchSuccess({ action: "reset" }, id)).toBe("已重置，等待重新识别")
  })
})
