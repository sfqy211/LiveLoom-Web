/**
 * 曲库与演唱识别面板的纯逻辑：选项文案、表单校验、请求体拼装、错误文案。
 * 不碰 DOM 和 React，方便单独测试。
 */
import {
  ApiError,
  type LibrarySongInput,
  type LibrarySource,
  type LookupProvider,
  type MatchAction,
  type ReviewStatus,
} from "@/lib/api"

export const SOURCE_LABELS: Record<LibrarySource, string> = {
  manual: "手工录入",
  lrclib: "LRCLIB",
  qq: "QQ 音乐",
}

export const PROVIDER_LABELS: Record<LookupProvider, string> = {
  lrclib: "LRCLIB",
  qq: "QQ 音乐",
}

export const LOOKUP_PROVIDERS: ReadonlyArray<{ value: LookupProvider; label: string }> = [
  { value: "lrclib", label: PROVIDER_LABELS.lrclib },
  { value: "qq", label: PROVIDER_LABELS.qq },
]

/** 复核的筛选：默认只看待确认。 */
export const REVIEW_STATUS_OPTIONS: ReadonlyArray<{ value: ReviewStatus; label: string }> = [
  { value: "review", label: "待确认" },
  { value: "none", label: "未识别" },
  { value: "pending", label: "识别中" },
  { value: "auto", label: "自动识别" },
  { value: "confirmed", label: "已确认" },
  { value: "rejected", label: "已驳回" },
  { value: "any", label: "全部" },
]

/** 前端预校验的上限，和接口的校验一致：超了后端会回 422，提前拦下来少一个来回。 */
export const LIBRARY_LIMITS = {
  title: 200,
  artist: 200,
  language: 16,
  alias: 200,
  aliases: 20,
  lyricsMin: 20,
  lyricsMax: 50_000,
} as const

/** 表单里的原文：别名是一行一个的文本。 */
export interface LibrarySongForm {
  title: string
  artist: string
  language: string
  aliases: string
  lyrics: string
}

/** 一行一个别名；去掉空白行与重复项。 */
export function parseAliases(text: string): string[] {
  const result: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const alias = line.trim()
    if (alias && !result.includes(alias)) result.push(alias)
  }
  return result
}

export type LibrarySongErrors = Partial<Record<keyof LibrarySongForm, string>>

/** 逐项校验，返回每项的问题；空对象表示可以提交。 */
export function validateLibrarySong(form: LibrarySongForm): LibrarySongErrors {
  const errors: LibrarySongErrors = {}
  const title = form.title.trim()
  if (!title) errors.title = "请填写歌名。"
  else if (title.length > LIBRARY_LIMITS.title) errors.title = `歌名最多 ${LIBRARY_LIMITS.title} 个字符。`
  if (form.artist.trim().length > LIBRARY_LIMITS.artist) errors.artist = `歌手最多 ${LIBRARY_LIMITS.artist} 个字符。`
  if (form.language.trim().length > LIBRARY_LIMITS.language) errors.language = `语种最多 ${LIBRARY_LIMITS.language} 个字符。`
  const aliases = parseAliases(form.aliases)
  if (aliases.length > LIBRARY_LIMITS.aliases) errors.aliases = `别名最多 ${LIBRARY_LIMITS.aliases} 个。`
  else if (aliases.some((alias) => alias.length > LIBRARY_LIMITS.alias)) errors.aliases = `每个别名最多 ${LIBRARY_LIMITS.alias} 个字符。`
  const lyrics = form.lyrics.trim()
  if (lyrics.length < LIBRARY_LIMITS.lyricsMin) errors.lyrics = `歌词至少 ${LIBRARY_LIMITS.lyricsMin} 个字符，可以直接粘贴，或从在线歌词源搜索。`
  else if (lyrics.length > LIBRARY_LIMITS.lyricsMax) errors.lyrics = `歌词最多 ${LIBRARY_LIMITS.lyricsMax} 个字符。`
  return errors
}

/**
 * 校验通过后拼成接口要的请求体：首尾空白去掉，没填的可选字段不出现。
 * 新建时没选歌词候选就是手工录入（`source: "manual"`）；选了就带上来源和它的键。
 */
export function toLibrarySongInput(form: LibrarySongForm, picked?: { source: LibrarySource; source_key: string }): LibrarySongInput {
  const aliases = parseAliases(form.aliases)
  const language = form.language.trim()
  return {
    title: form.title.trim(),
    artist: form.artist.trim(),
    lyrics: form.lyrics.trim(),
    source: picked?.source ?? "manual",
    ...(picked ? { source_key: picked.source_key } : {}),
    ...(language ? { language } : {}),
    ...(aliases.length ? { aliases } : {}),
  }
}

/** 得分：0–1 的显示成百分比，更大的原样保留一位小数。 */
export function formatScore(score: number): string {
  if (!Number.isFinite(score)) return "—"
  return score <= 1 ? `${Math.round(score * 100)}%` : score.toFixed(1)
}

/** 歌词预览：折成一行，最多 120 字。 */
export function lyricsPreview(lyrics: string): string {
  const line = lyrics.replace(/\s+/g, " ").trim()
  return line.length > 120 ? `${line.slice(0, 120)}…` : line
}

function isReason(error: ApiError, reason: string): boolean {
  return error.reason === reason
}

/** 曲库增删改失败时的说法。409 要分清是「重复」还是别的冲突。 */
export function describeLibraryError(error: ApiError): string {
  if (error.status === 401 || error.status === 403) return "请使用管理员账号重新登录。"
  if (error.status === 409 && isReason(error, "song already exists")) {
    return "曲库里已有这首歌。请编辑已有条目，或换个歌名。"
  }
  if (error.status === 404) return "这首歌不在曲库里，可能刚被删除。列表会自动刷新。"
  if (error.status === 422) {
    const field = { "invalid title": "歌名", "invalid artist": "歌手", "invalid lyrics": "歌词", "invalid aliases": "别名" }[error.reason ?? ""]
    return field ? `${field}不符合要求，请检查长度后再试。` : "提交的内容不符合要求，请检查后再试。"
  }
  return describeSongbookFailure(error)
}

/** 在线歌词源搜索失败：上游不可用、来源没启用、参数不全各有一句。 */
export function describeLookupError(error: ApiError): string {
  if (error.status === 502 || isReason(error, "lyric provider unavailable")) {
    return "歌词源暂时不可用。稍后再试，或直接把歌词粘贴到下面的文本框。"
  }
  if (error.status === 422 && isReason(error, "provider disabled")) {
    return "这个歌词源没有启用。换一个来源，或直接粘贴歌词。"
  }
  if (error.status === 422) return "搜索条件不完整：请先填写歌名。"
  if (error.status === 401 || error.status === 403) return "请使用管理员账号重新登录。"
  return describeSongbookFailure(error, "歌词源")
}

/** 复核操作失败：没有候选可确认、歌曲不存在或已停用。 */
export function describeMatchError(error: ApiError): string {
  if (error.status === 409 && isReason(error, "no candidate to confirm")) return "这段演唱没有可确认的候选。可以先纠正为曲库里的歌，或判定「都不是」。"
  if (error.status === 404 && isReason(error, "unknown song")) return "要纠正成的那首歌不在曲库里，或者已经停用。"
  if (error.status === 404) return "这段演唱已经不在了，可能刚被重新识别。列表会自动刷新。"
  if (error.status === 401 || error.status === 403) return "请使用管理员账号重新登录。"
  return describeSongbookFailure(error, "复核操作")
}

/** 重新识别失败。 */
export function describeRescanError(error: ApiError): string {
  if (error.status === 404) return "要重扫的场次不存在，或已被撤回。"
  if (error.status === 422) return "重扫的范围无效：场次 ID 要是 UUID，主播 UID 要是纯数字。"
  if (error.status === 401 || error.status === 403) return "请使用管理员账号重新登录。"
  return describeSongbookFailure(error, "重新识别")
}

function describeSongbookFailure(error: ApiError, what = "操作"): string {
  switch (error.kind) {
    case "network":
      return `${what}没有完成：没能连上归档服务，请检查网络后重试。`
    case "parse":
      return `${what}没有完成：归档服务返回的数据和预期不符，可能正在升级，稍后再试。`
    case "invalid":
      return `${what}没有完成：请求的参数无效。`
    default:
      return `${what}没有完成：归档服务返回了错误${error.status ? `（HTTP ${error.status}）` : ""}。稍后重试；如果一直出现，就是服务端的问题。`
  }
}

/** 重扫的三种范围。 */
export const RESCAN_SCOPES = [
  { value: "session", label: "某一场" },
  { value: "streamer", label: "某位主播" },
  { value: "all", label: "全部" },
] as const

export type RescanScopeKind = (typeof RESCAN_SCOPES)[number]["value"]

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** 重扫对话框的输入校验：范围不同，要填的东西不同。 */
export function validateRescan(scope: RescanScopeKind, target: string): string | undefined {
  if (scope === "all") return undefined
  const value = target.trim()
  if (!value) return scope === "session" ? "请填写场次 ID。" : "请填写主播 UID。"
  if (scope === "session" && !UUID_PATTERN.test(value)) return "场次 ID 应该是 UUID 的形式，可以从场次页面的地址栏里复制。"
  if (scope === "streamer" && !/^\d{1,20}$/.test(value)) return "主播 UID 应该是纯数字。"
  return undefined
}

/** 重扫结果的一句话。 */
export function describeRescanResult(result: { queued: number; processed: number; remaining: number }): string {
  const parts = [`已加入队列 ${result.queued} 段`, `已处理 ${result.processed} 段`]
  if (result.remaining > 0) parts.push(`剩余 ${result.remaining} 段稍后由后台处理`)
  else parts.push("全部处理完毕")
  return parts.join("，") + "。"
}

/** 复核操作成功后的提示。 */
export function describeMatchSuccess(action: MatchAction, identification: { title: string | null }): string {
  switch (action.action) {
    case "confirm":
      return `已确认《${identification.title ?? "未知歌曲"}》`
    case "correct":
      return `已纠正为《${identification.title ?? "未知歌曲"}》`
    case "reject":
      return "已标记为「都不是」"
    case "reset":
      return "已重置，等待重新识别"
  }
}
