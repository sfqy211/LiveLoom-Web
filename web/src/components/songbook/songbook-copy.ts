/**
 * 歌单与日程页的纯逻辑：排序选项、语种标签、直播内时间点、场次深链、月份运算、错误文案。
 * 不碰 DOM 和 React，方便单独测试。
 */
import { formatArchiveDay, formatArchiveTime } from "@danmaku-kit/ui/display"
import { ApiError, type SongSort } from "@/lib/api"
import { formatDuration } from "@/lib/format"

export const SONG_SORT_OPTIONS: ReadonlyArray<{ value: SongSort; label: string }> = [
  { value: "count", label: "演唱最多" },
  { value: "recent", label: "最近演唱" },
  { value: "title", label: "歌名" },
]

/** 曲库里的语种标签。只翻译常见的几种，其余原样显示。 */
const LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  zh: "中文", yue: "粤语", ja: "日语", ko: "韩语", en: "英语", fr: "法语", de: "德语", es: "西班牙语", it: "意大利语",
}

export function languageLabel(code: string | null | undefined): string | undefined {
  const value = code?.trim()
  if (!value) return undefined
  return LANGUAGE_LABELS[value.toLowerCase()] ?? value
}

/**
 * 这一段演唱开始的绝对时刻（Unix 毫秒）。
 *
 * 场次详情里的 `start_ms` 是绝对时刻；契约的示例值（2531000）却像是开播后的偏移。
 * 两者量级相差九个数量级，比较一下就能分辨：比开播时间还小的一定是偏移，加上开播时间即可。
 */
export function absoluteStart(liveStartMs: number, startMs: number): number {
  return startMs < liveStartMs ? liveStartMs + startMs : startMs
}

/** 场次深链：打开即定位到这一刻。 */
export function sessionLink(sessionId: string, atMs: number): string {
  return `/sessions/${sessionId}?at=${atMs}`
}

/** 直播内的时钟：开播后 0:42:17。负数或坏数据按 0 处理，不出现负号。 */
export function formatOffsetClock(ms: number): string {
  const total = Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : 0
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${hours}:${pad(minutes)}:${pad(seconds)}`
}

/** 「开播后 42 分钟」「开播后 1 小时 20 分」。 */
export function describeOffset(ms: number): string {
  return `开播后 ${formatDuration(ms)}`
}

/**
 * 北京时间。同一天只写时刻「19:29:17」；跨过零点的那一段带上月日「12-14 00:15:00」，
 * 不然一列里会出现两个看起来一样的时刻。
 */
export function describeBeijingTime(atMs: number, referenceMs: number): string {
  const clock = formatArchiveTime(atMs, true)
  return formatArchiveDay(atMs) === formatArchiveDay(referenceMs) ? clock : `${formatArchiveDay(atMs).slice(5)} ${clock}`
}

/** 日历格子的说明：日期、星期、几场、有没有演唱。 */
export function describeCalendarDay(day: string, sessions: ReadonlyArray<{ song_count: number }>): string {
  const weekday = "一二三四五六日"[firstWeekdayOf(day)]
  const count = sessions.length
  if (count === 0) return `${day} 周${weekday} · 没有直播`
  const singing = sessions.some((session) => session.song_count > 0)
  return `${day} 周${weekday} · ${count} 场${singing ? "，有演唱" : ""}`
}

/** 0 = 周一 … 6 = 周日。 */
export function firstWeekdayOf(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7
}

const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/

/** 月份加减：("2026-12", 1) → "2027-01"。只做日历字段的运算，不经过时间戳。 */
export function shiftMonth(month: string, offset: number): string {
  const match = MONTH_PATTERN.exec(month)
  if (!match) return month
  const index = Number(match[1]) * 12 + (Number(match[2]) - 1) + offset
  const year = Math.floor(index / 12)
  const monthOfYear = (index % 12 + 12) % 12 + 1
  return `${year}-${String(monthOfYear).padStart(2, "0")}`
}

/** 这个月有几天。 */
export function daysInMonth(month: string): number {
  const match = MONTH_PATTERN.exec(month)
  if (!match) return 0
  return new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate()
}

/** 这个月 1 号是星期几：0 = 周一 … 6 = 周日（周一开头排）。 */
export function firstWeekday(month: string): number {
  const match = MONTH_PATTERN.exec(month)
  if (!match) return 0
  return (new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)).getUTCDay() + 6) % 7
}

/** 某一时刻所在的北京时间月份。 */
export function beijingMonth(ms: number): string {
  return formatArchiveDay(ms).slice(0, 7)
}

/**
 * 页面加载时的「现在」。默认月份要在渲染里用它，而渲染函数里不能读 `Date.now()`
 * （React 编译器的 lint 规则会拦）；「回到本月」在事件回调里现算，不受这份缓存影响。
 */
export const loadedAtMs = Date.now()

/** 此刻所在的北京时间月份（只能在事件回调、effect 里调用）。 */
export function currentBeijingMonth(): string {
  return beijingMonth(Date.now())
}

/** 「2026年12月」。 */
export function monthLabel(month: string): string {
  const match = MONTH_PATTERN.exec(month)
  return match ? `${match[1]}年${Number(match[2])}月` : month
}

/** 取数失败时按原因说明。和名录、场次页同一套口径。 */
export function describeSongbookError(error: ApiError, what = "歌单"): { title: string; description: string } {
  switch (error.kind) {
    case "network":
      return {
        title: `${what}没能取回来`,
        description: "没能连上归档服务。请检查网络连接，恢复之后重试即可。",
      }
    case "http":
      if (error.status === 502 || error.status === 503 || error.status === 504) {
        return {
          title: "归档服务暂时不可用",
          description: `服务返回了 HTTP ${error.status}，可能正在重启或负载过高。稍后重试通常就能恢复。`,
        }
      }
      return {
        title: "归档服务出了点问题",
        description: `服务返回了 HTTP ${error.status}。可以稍后重试；如果一直出现，就是服务端的问题，不是你的操作造成的。`,
      }
    case "invalid":
      return {
        title: "这个请求无法完成",
        description: "链接里的参数无效。请从主播页重新进入，或者清除地址栏里多余的参数。",
      }
    case "missing":
      return {
        title: "内容不存在或已被撤回",
        description: "它可能刚被撤下，或者链接已经过期。可以回到主播页重新找。",
      }
    case "parse":
      return {
        title: `${what}数据读不懂`,
        description: "归档服务返回的数据和预期的格式对不上，多半是服务正在升级。稍后重试；如果持续出现，说明网页和服务的版本不一致。",
      }
  }
}
