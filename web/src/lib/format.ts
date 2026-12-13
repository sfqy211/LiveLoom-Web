import { formatArchiveDay, formatArchiveDateTime, formatArchiveTime } from "@danmaku-kit/ui/display"

/** 归档时间固定按北京时间展示，规则由共享包提供，和客户端、Recorder 看到的是同一刻。 */
export const formatDay = formatArchiveDay
export const formatTime = formatArchiveTime
export const formatDateTime = formatArchiveDateTime

/** 数量的中文紧凑写法：9,865 → "9,865"；22,575,735 → "2257.6 万"。 */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  if (abs < 10_000) return value.toLocaleString("zh-CN")
  if (abs < 100_000_000) return `${compact(value / 10_000, 1)} 万`
  return `${compact(value / 100_000_000, 2)} 亿`
}

function compact(value: number, digits: number): string {
  return value.toLocaleString("zh-CN", { maximumFractionDigits: digits })
}

/** 时长的中文写法：毫秒 → "3 小时 14 分"、"42 分钟"、"不足 1 分钟"。 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—"
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "不足 1 分钟"
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${minutes} 分钟`
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分`
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"]
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/

/** "YYYY-MM-DD" → 当天零点的 UTC 时间。只用它做日历运算，不涉及时区换算。 */
function dayToUtc(day: string): Date | null {
  const match = DAY_PATTERN.exec(day)
  if (!match) return null
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
}

/** 归档日期的相对标签：今天 / 昨天 / 12月10日 周四 / 2025年12月10日 周三。入参是北京时间日期。 */
export function formatDayLabel(day: string, today = formatArchiveDay(Date.now())): string {
  const date = dayToUtc(day)
  if (!date) return day
  const now = dayToUtc(today)
  const diff = now ? Math.round((now.getTime() - date.getTime()) / 86_400_000) : Number.NaN
  if (diff === 0) return "今天"
  if (diff === 1) return "昨天"
  const month = date.getUTCMonth() + 1
  const dateOfMonth = date.getUTCDate()
  const weekday = `周${WEEKDAYS[date.getUTCDay()]}`
  if (now && date.getUTCFullYear() === now.getUTCFullYear()) return `${month}月${dateOfMonth}日 ${weekday}`
  return `${date.getUTCFullYear()}年${month}月${dateOfMonth}日 ${weekday}`
}

/** Date（本地时区的某个日历日）→ "YYYY-MM-DD"，只取它的年月日字段。 */
export function toDateInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * "YYYY-MM-DD" → 当天零点的 Date（本地时区），供日历组件使用。非法输入返回 undefined。
 * Date 构造器会把 13 月、32 日自动进位，所以必须校验并回读比对。
 */
export function fromDateInput(day: string | undefined): Date | undefined {
  const match = DAY_PATTERN.exec(day ?? "")
  if (!match) return undefined
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  return toDateInput(date) === day ? date : undefined
}
