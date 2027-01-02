/**
 * 主播「会唱歌单」批量导入解析、表单校验与错误文案（纯函数，无 DOM / React）。
 *
 * 支持：
 * - Excel 工作簿（`.xlsx` / `.xls` / `.ods`），自动匹配含「歌名」表头的工作表
 * - CSV / TSV（带 RFC 4180 引号处理、UTF-8 BOM 剥离、Windows GB18030 回退、中英文表头自动映射）
 * - JSON 数组（[{ title, artist, language, tags, remark, clip_url, featured }]）
 * - 纯文本行（`歌名 - 歌手`、`歌名 — 歌手` 或单列 `歌名`，忽略空行与 `#` 注释）
 *
 * 原生兼容 9 列常见导出格式：
 * `序号 | 歌名 | 歌手 | 语言 | 曲风 | 付费 | 大航海 | 歌切 | 备注`
 */
import { ApiError, type RepertoireImportItem, type RepertoireSource } from "@/lib/api"

export const REPERTOIRE_SOURCE_LABELS: Record<RepertoireSource, string> = {
  manual: "手工录入",
  import: "批量导入",
  recognized: "识别收录",
}

export const REPERTOIRE_LIMITS = {
  title: 200,
  artist: 200,
  language: 16,
  tag: 40,
  tags: 10,
  remark: 300,
  clipUrl: 500,
  importMax: 5000,
} as const

export const REPERTOIRE_CSV_TEMPLATE = `\uFEFF序号,歌名,歌手,语言,曲风,付费,大航海,歌切,备注
1,夜曲,周杰伦,国语,流行,,,https://www.bilibili.com/video/BV1xx411c7mD,原调可唱
2,赤伶,HITA,国语,古风,,舰长,,副歌降两key
`

export interface RepertoireSongForm {
  title: string
  artist: string
  language: string
  tags: string
  remark: string
  clip_url: string
  featured: boolean
}

export type RepertoireSongErrors = Partial<Record<keyof RepertoireSongForm, string>>

export function parseTags(text: string): string[] {
  const result: string[] = []
  for (const part of text.split(/[,，、;；/|]+/)) {
    const tag = part.trim()
    if (tag && !result.includes(tag)) result.push(tag)
  }
  return result
}

export function normalizeClipUrl(raw: string): string | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (/^BV[0-9A-Za-z]{10,}$/i.test(trimmed)) {
    return `https://www.bilibili.com/video/${trimmed}`
  }
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return trimmed
  }
  return undefined
}

export function validateRepertoireSong(form: RepertoireSongForm): RepertoireSongErrors {
  const errors: RepertoireSongErrors = {}
  const title = form.title.trim()
  if (!title) errors.title = "请填写歌名。"
  else if (title.length > REPERTOIRE_LIMITS.title) errors.title = `歌名最多 ${REPERTOIRE_LIMITS.title} 个字符。`
  if (form.artist.trim().length > REPERTOIRE_LIMITS.artist) {
    errors.artist = `歌手最多 ${REPERTOIRE_LIMITS.artist} 个字符。`
  }
  if (form.language.trim().length > REPERTOIRE_LIMITS.language) {
    errors.language = `语种最多 ${REPERTOIRE_LIMITS.language} 个字符。`
  }
  const tags = parseTags(form.tags)
  if (tags.length > REPERTOIRE_LIMITS.tags) {
    errors.tags = `标签最多 ${REPERTOIRE_LIMITS.tags} 个。`
  } else if (tags.some((t) => t.length > REPERTOIRE_LIMITS.tag)) {
    errors.tags = `每个标签最多 ${REPERTOIRE_LIMITS.tag} 个字符。`
  }
  if (form.remark.trim().length > REPERTOIRE_LIMITS.remark) {
    errors.remark = `备注最多 ${REPERTOIRE_LIMITS.remark} 个字符。`
  }
  const clip = form.clip_url.trim()
  if (clip) {
    if (clip.length > REPERTOIRE_LIMITS.clipUrl) {
      errors.clip_url = `歌切链接最多 ${REPERTOIRE_LIMITS.clipUrl} 个字符。`
    } else if (!normalizeClipUrl(clip)) {
      errors.clip_url = "请填写 http(s):// 链接或 B 站 BV 号。"
    }
  }
  return errors
}

export function describeRepertoireError(error: ApiError): string {
  if (error.status === 401 || error.status === 403) return "请使用管理员账号重新登录。"
  if (error.status === 409 && error.reason === "song already in repertoire") {
    return "这位主播的歌单里已经有这首歌了。"
  }
  if (error.status === 404) return "这首歌不在歌单里，可能已被删除或隐藏。"
  if (error.status === 422) {
    const map: Record<string, string> = {
      "invalid streamer uid": "主播 UID 无效。",
      "invalid title": "歌名不能为空且最多 200 个字符。",
      "invalid artist": "歌手最多 200 个字符。",
      "invalid language": "语种最多 16 个字符。",
      "invalid tags": "标签最多 10 个，每个最多 40 个字符。",
      "invalid remark": "备注最多 300 个字符。",
      "invalid clip_url": "歌切链接需为 http(s):// 网址或 B 站 BV 号。",
      "invalid import items": "导入列表不能为空且单次最多 5000 首。",
      "repertoire limit reached": "已达到单主播歌单上限（5000 首）。",
    }
    return map[error.reason ?? ""] ?? "提交的内容不符合要求，请检查后再试。"
  }
  if (error.kind === "network") return "无法连接归档服务，请检查网络后重试。"
  return error.message || "操作失败，请稍后重试。"
}

export interface ParsedImportResult {
  format: "xlsx" | "json" | "csv" | "tsv" | "text" | "empty"
  items: RepertoireImportItem[]
  errors: string[]
}

type FieldKey =
  | "ignore"
  | "title"
  | "artist"
  | "language"
  | "tags"
  | "paid"
  | "guard"
  | "clip"
  | "remark"
  | "featured"

const HEADER_ALIASES: Readonly<Record<string, FieldKey>> = {
  序号: "ignore",
  编号: "ignore",
  no: "ignore",
  "no.": "ignore",
  index: "ignore",
  "#": "ignore",
  title: "title",
  name: "title",
  song: "title",
  歌名: "title",
  曲名: "title",
  歌曲: "title",
  歌曲名: "title",
  artist: "artist",
  singer: "artist",
  歌手: "artist",
  原唱: "artist",
  演唱者: "artist",
  language: "language",
  lang: "language",
  语种: "language",
  语言: "language",
  tags: "tags",
  tag: "tags",
  style: "tags",
  genre: "tags",
  category: "tags",
  曲风: "tags",
  风格: "tags",
  标签: "tags",
  分类: "tags",
  paid: "paid",
  sc: "paid",
  付费: "paid",
  点歌费: "paid",
  guard: "guard",
  大航海: "guard",
  舰长: "guard",
  clip: "clip",
  clip_url: "clip",
  bv: "clip",
  歌切: "clip",
  切片: "clip",
  视频: "clip",
  链接: "clip",
  remark: "remark",
  note: "remark",
  notes: "remark",
  备注: "remark",
  说明: "remark",
  要求: "remark",
  featured: "featured",
  pin: "featured",
  pinned: "featured",
  置顶: "featured",
  招牌: "featured",
  推荐: "featured",
}

function parseBool(raw: unknown): boolean {
  if (typeof raw === "boolean") return raw
  if (typeof raw === "number") return raw === 1
  if (typeof raw !== "string") return false
  const v = raw.trim().toLowerCase()
  return (
    v === "true"
    || v === "1"
    || v === "yes"
    || v === "y"
    || v === "是"
    || v === "√"
    || v === "✓"
    || v === "招牌"
    || v === "置顶"
  )
}

function isFalsyCell(raw: string): boolean {
  const v = raw.trim().toLowerCase()
  return !v || v === "否" || v === "无" || v === "0" || v === "false" || v === "no" || v === "n" || v === "-" || v === "/"
}

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text
}

/** RFC 4180 风格的分隔符解析（支持引号内包含分隔符和换行）。 */
function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let inQuotes = false
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === "\"") {
        if (text[i + 1] === "\"") {
          field += "\""
          i += 2
          continue
        }
        inQuotes = false
        i += 1
        continue
      }
      field += ch
      i += 1
      continue
    }
    if (ch === "\"" && field === "") {
      inQuotes = true
      i += 1
      continue
    }
    if (ch === delimiter) {
      row.push(field)
      field = ""
      i += 1
      continue
    }
    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1
      row.push(field)
      rows.push(row)
      row = []
      field = ""
      i += 1
      continue
    }
    field += ch
    i += 1
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0))
}

function parseJsonImport(text: string): ParsedImportResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { format: "json", items: [], errors: ["JSON 格式不正确，请检查逗号、引号和括号。"] }
  }
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "object" && raw !== null && Array.isArray((raw as { items?: unknown }).items)
      ? (raw as { items: unknown[] }).items
      : null
  if (!list) {
    return { format: "json", items: [], errors: ["JSON 应为歌曲数组，或包含 items 数组的对象。"] }
  }
  const items: RepertoireImportItem[] = []
  const errors: string[] = []
  list.forEach((entry, index) => {
    if (typeof entry !== "object" || entry === null) {
      errors.push(`第 ${index + 1} 项不是对象。`)
      return
    }
    const obj = entry as Record<string, unknown>
    const title = typeof obj.title === "string" ? obj.title.trim() : ""
    if (!title) {
      errors.push(`第 ${index + 1} 项缺少歌名（title）。`)
      return
    }
    const artist = typeof obj.artist === "string" ? obj.artist.trim() : ""
    const language = typeof obj.language === "string" ? obj.language.trim() : undefined
    const tags = Array.isArray(obj.tags)
      ? obj.tags.filter((t): t is string => typeof t === "string").map((t) => t.trim()).filter(Boolean)
      : typeof obj.tags === "string"
        ? parseTags(obj.tags)
        : undefined
    const remark = typeof obj.remark === "string" ? obj.remark.trim() : undefined
    const clipUrl = typeof obj.clip_url === "string" ? normalizeClipUrl(obj.clip_url) : undefined
    const featured = obj.featured !== undefined ? parseBool(obj.featured) : undefined
    items.push({
      title,
      ...(artist ? { artist } : {}),
      ...(language ? { language } : {}),
      ...(tags && tags.length > 0 ? { tags } : {}),
      ...(remark ? { remark } : {}),
      ...(clipUrl ? { clip_url: clipUrl } : {}),
      ...(featured ? { featured } : {}),
    })
  })
  return { format: "json", items, errors }
}

function appendRemark(base: string, extra: string): string {
  if (!extra || base.includes(extra)) return base
  const joined = base ? `${base}；${extra}` : extra
  return joined.slice(0, REPERTOIRE_LIMITS.remark)
}

function addUniqueTag(tags: string[], tag: string) {
  const clean = tag.trim()
  if (clean && !tags.includes(clean) && tags.length < REPERTOIRE_LIMITS.tags) {
    tags.push(clean)
  }
}

function mapRow(
  cells: string[],
  headerMap: Array<FieldKey | undefined>,
  rowNumber: number,
): { item?: RepertoireImportItem; error?: string } {
  const data: Partial<Record<FieldKey, string>> = {}
  headerMap.forEach((key, col) => {
    if (!key || key === "ignore") return
    const val = (cells[col] ?? "").trim()
    if (!val) return
    if (key === "tags" && data.tags) {
      data.tags = `${data.tags},${val}`
    } else if (key === "remark" && data.remark) {
      data.remark = `${data.remark}；${val}`
    } else {
      data[key] = val
    }
  })
  if (!data.title) {
    return { error: `第 ${rowNumber} 行缺少歌名。` }
  }

  const tags = data.tags ? parseTags(data.tags).slice(0, REPERTOIRE_LIMITS.tags) : []
  let remark = data.remark ? data.remark.slice(0, REPERTOIRE_LIMITS.remark) : ""
  let clipUrl: string | undefined

  if (data.paid && !isFalsyCell(data.paid)) {
    addUniqueTag(tags, "付费")
    const val = data.paid.trim()
    if (!parseBool(val) && val !== "付费") {
      remark = appendRemark(remark, `付费：${val}`)
    }
  }

  if (data.guard && !isFalsyCell(data.guard)) {
    const val = data.guard.trim()
    if (val === "舰长" || val === "提督" || val === "总督") {
      addUniqueTag(tags, val)
    } else {
      addUniqueTag(tags, "大航海")
      if (!parseBool(val) && val !== "大航海") {
        remark = appendRemark(remark, `大航海：${val}`)
      }
    }
  }

  if (data.clip) {
    const normalized = normalizeClipUrl(data.clip)
    if (normalized) {
      clipUrl = normalized
    } else if (!isFalsyCell(data.clip)) {
      remark = appendRemark(remark, `歌切：${data.clip.trim()}`)
    }
  }

  return {
    item: {
      title: data.title,
      ...(data.artist ? { artist: data.artist } : {}),
      ...(data.language ? { language: data.language } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(remark ? { remark } : {}),
      ...(clipUrl ? { clip_url: clipUrl } : {}),
      ...(data.featured && parseBool(data.featured) ? { featured: true } : {}),
    },
  }
}

function findHeaderRow(rows: string[][]): { index: number; headerMap: Array<FieldKey | undefined> } | null {
  const limit = Math.min(rows.length, 5)
  for (let i = 0; i < limit; i += 1) {
    const headerMap = rows[i].map((cell) => HEADER_ALIASES[stripBom(cell).trim().toLowerCase()])
    if (headerMap.some((k) => k === "title")) {
      return { index: i, headerMap }
    }
  }
  return null
}

/** 解析二维表格行（Excel / CSV / TSV 共用），自动识别前 5 行内的表头。 */
export function parseRepertoireRows(
  rawRows: string[][],
  format: "xlsx" | "csv" | "tsv",
): ParsedImportResult {
  const rows = rawRows.filter((r) => r.some((cell) => cell.trim().length > 0))
  if (rows.length === 0) return { format, items: [], errors: [] }

  const header = findHeaderRow(rows)
  const effectiveMap: Array<FieldKey | undefined> = header
    ? header.headerMap
    : ["title", "artist", "language", "tags", "remark", "featured"]
  const startRow = header ? header.index + 1 : 0

  const items: RepertoireImportItem[] = []
  const errors: string[] = []
  for (let i = startRow; i < rows.length; i += 1) {
    const firstCell = (rows[i][0] ?? "").trim()
    if (firstCell.startsWith("#")) continue
    const result = mapRow(rows[i], effectiveMap, i + 1)
    if (result.item) items.push(result.item)
    else if (result.error) errors.push(result.error)
  }
  return { format, items, errors }
}

function parsePlainText(text: string): ParsedImportResult {
  const items: RepertoireImportItem[] = []
  const errors: string[] = []
  const lines = text.split(/\r?\n/)
  lines.forEach((rawLine, index) => {
    const line = rawLine.trim()
    if (!line || line.startsWith("#")) return
    // 支持 `歌名 - 歌手` / `歌名 — 歌手` / `歌名 – 歌手`
    const match = /^(.+?)\s+[-—–]\s+(.+)$/.exec(line)
    if (match) {
      const title = match[1].trim()
      const artist = match[2].trim()
      if (!title) {
        errors.push(`第 ${index + 1} 行缺少歌名。`)
        return
      }
      items.push({ title, ...(artist ? { artist } : {}) })
      return
    }
    items.push({ title: line })
  })
  return { format: "text", items, errors }
}

/** 自动识别并解析粘贴的文本或已解码的文件文本。 */
export function parseRepertoireText(rawText: string, filename?: string): ParsedImportResult {
  const text = stripBom(rawText).trim()
  if (!text) return { format: "empty", items: [], errors: [] }

  const lowerName = filename?.toLowerCase() ?? ""
  if (lowerName.endsWith(".json") || text.startsWith("[") || text.startsWith("{")) {
    return parseJsonImport(text)
  }
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ""
  if (lowerName.endsWith(".tsv") || firstLine.includes("\t")) {
    return parseRepertoireRows(parseDelimited(text, "\t"), "tsv")
  }
  if (lowerName.endsWith(".csv") || firstLine.includes(",")) {
    return parseRepertoireRows(parseDelimited(text, ","), "csv")
  }
  return parsePlainText(text)
}

async function readBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer()
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as ArrayBuffer)
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"))
    reader.readAsArrayBuffer(file)
  })
}

function decodeTextBuffer(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer)
  } catch {
    return new TextDecoder("gb18030").decode(buffer)
  }
}

/** 解析用户上传的歌单文件（支持 .xlsx / .xls / .ods / .csv / .tsv / .txt / .json）。 */
export async function parseRepertoireFile(file: File): Promise<ParsedImportResult> {
  const lower = file.name.toLowerCase()
  const buffer = await readBuffer(file)

  if (lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".ods")) {
    const XLSX = await import("xlsx")
    const workbook = XLSX.read(buffer, { type: "array" })
    if (workbook.SheetNames.length === 0) {
      return { format: "xlsx", items: [], errors: ["工作簿中没有找到工作表。"] }
    }
    // 优先挑选前 5 行含「歌名」表头的工作表，否则回退到第一张表。
    let chosenRows: string[][] | null = null
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName]
      const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", raw: false })
      const rows = raw.map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? "").trim()) : []))
      const nonEmpty = rows.filter((r) => r.some((c) => c.length > 0))
      if (findHeaderRow(nonEmpty)) {
        chosenRows = nonEmpty
        break
      }
      if (!chosenRows) chosenRows = nonEmpty
    }
    return parseRepertoireRows(chosenRows ?? [], "xlsx")
  }

  return parseRepertoireText(decodeTextBuffer(buffer), file.name)
}
