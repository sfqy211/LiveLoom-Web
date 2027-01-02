import { describe, expect, it } from "vitest"
import * as XLSX from "xlsx"
import {
  parseRepertoireFile,
  parseRepertoireRows,
  parseRepertoireText,
  parseTags,
  validateRepertoireSong,
} from "./repertoire-import"

describe("parseTags", () => {
  it("支持中英文分隔符并去重", () => {
    expect(parseTags("华语，流行/抒情、华语;ACG|治愈")).toEqual([
      "华语",
      "流行",
      "抒情",
      "ACG",
      "治愈",
    ])
  })
})

describe("parseRepertoireText", () => {
  it("解析带 UTF-8 BOM 和引号的 CSV", () => {
    const csv = `\uFEFF歌名,歌手,语种,标签,备注,招牌
"夜曲, Live",周杰伦,zh,"华语/经典","原调, 可点",是
Lemon,米津玄師,ja,日语,降两key,否
`
    const result = parseRepertoireText(csv, "songs.csv")
    expect(result.format).toBe("csv")
    expect(result.errors).toEqual([])
    expect(result.items).toEqual([
      {
        title: "夜曲, Live",
        artist: "周杰伦",
        language: "zh",
        tags: ["华语", "经典"],
        remark: "原调, 可点",
        featured: true,
      },
      {
        title: "Lemon",
        artist: "米津玄師",
        language: "ja",
        tags: ["日语"],
        remark: "降两key",
      },
    ])
  })

  it("解析 TSV 与英文表头", () => {
    const tsv = "title\tartist\ttags\n晴天\t周杰伦\t华语,抒情\n"
    const result = parseRepertoireText(tsv, "list.tsv")
    expect(result.format).toBe("tsv")
    expect(result.errors).toEqual([])
    expect(result.items).toEqual([
      { title: "晴天", artist: "周杰伦", tags: ["华语", "抒情"] },
    ])
  })

  it("解析 JSON 数组并报告无效条目", () => {
    const json = JSON.stringify([
      { title: "星河信使", artist: "测试", tags: ["治愈"], featured: true },
      { artist: "缺歌名" },
    ])
    const result = parseRepertoireText(json, "list.json")
    expect(result.format).toBe("json")
    expect(result.items).toEqual([
      { title: "星河信使", artist: "测试", tags: ["治愈"], featured: true },
    ])
    expect(result.errors).toHaveLength(1)
  })

  it("解析纯文本列表（歌名 - 歌手 与单列歌名，忽略注释和空行）", () => {
    const txt = `# 主播歌单
夜曲 - 周杰伦
晴天 — 周杰伦

Lemon
`
    const result = parseRepertoireText(txt)
    expect(result.format).toBe("text")
    expect(result.errors).toEqual([])
    expect(result.items).toEqual([
      { title: "夜曲", artist: "周杰伦" },
      { title: "晴天", artist: "周杰伦" },
      { title: "Lemon" },
    ])
  })
  it("解析 9 列 Excel 工作簿（序号、歌名、歌手、语言、曲风、付费、大航海、歌切、备注）", async () => {
    const aoa = [
      ["序号", "歌名", "歌手", "语言", "曲风", "付费", "大航海", "歌切", "备注"],
      [1, "123我爱你", "新乐尘符 (贺子玲)", "国语", "流行", "", "", "", ""],
      [2, "赤伶", "HITA", "国语", "古风", "是", "舰长", "BV1xx411c7mD", "原调"],
      [3, "8月31日", "初音未来", "日语", "", "30元", "无", "https://www.bilibili.com/video/BV1ab411c7mD", ""],
      [4, "I LOMO U", "GALA乐队", "", "流行", "否", "提督", "", "仅副歌"],
    ]
    const sheet = XLSX.utils.aoa_to_sheet(aoa)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, sheet, "导出")
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer
    const file = new File([buf], "导出.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })

    const result = await parseRepertoireFile(file)
    expect(result.format).toBe("xlsx")
    expect(result.errors).toEqual([])
    expect(result.items).toEqual([
      {
        title: "123我爱你",
        artist: "新乐尘符 (贺子玲)",
        language: "国语",
        tags: ["流行"],
      },
      {
        title: "赤伶",
        artist: "HITA",
        language: "国语",
        tags: ["古风", "付费", "舰长"],
        remark: "原调",
        clip_url: "https://www.bilibili.com/video/BV1xx411c7mD",
      },
      {
        title: "8月31日",
        artist: "初音未来",
        language: "日语",
        tags: ["付费"],
        remark: "付费：30元",
        clip_url: "https://www.bilibili.com/video/BV1ab411c7mD",
      },
      {
        title: "I LOMO U",
        artist: "GALA乐队",
        tags: ["流行", "提督"],
        remark: "仅副歌",
      },
    ])
  })

  it("parseRepertoireRows 兼容前置说明行并自动识别表头", () => {
    const result = parseRepertoireRows(
      [
        ["主播歌单导出"],
        ["序号", "歌名", "歌手", "语言", "曲风", "付费", "大航海", "歌切", "备注"],
        ["1", "晴天", "周杰伦", "国语", "流行", "", "是", "旧切片文字", ""],
      ],
      "csv",
    )
    expect(result.errors).toEqual([])
    expect(result.items).toEqual([
      {
        title: "晴天",
        artist: "周杰伦",
        language: "国语",
        tags: ["流行", "大航海"],
        remark: "歌切：旧切片文字",
      },
    ])
  })
})

describe("validateRepertoireSong", () => {
  it("空歌名和非法歌切链接报错，合法表单通过", () => {
    expect(
      validateRepertoireSong({
        title: "   ",
        artist: "",
        language: "",
        tags: "",
        remark: "",
        clip_url: "",
        featured: false,
      }).title,
    ).toBeTruthy()
    expect(
      validateRepertoireSong({
        title: "夜曲",
        artist: "周杰伦",
        language: "zh",
        tags: "华语,流行",
        remark: "原调",
        clip_url: "not-a-url",
        featured: true,
      }).clip_url,
    ).toBeTruthy()
    expect(
      validateRepertoireSong({
        title: "夜曲",
        artist: "周杰伦",
        language: "zh",
        tags: "华语,流行",
        remark: "原调",
        clip_url: "BV1xx411c7mD",
        featured: true,
      }),
    ).toEqual({})
  })
})
