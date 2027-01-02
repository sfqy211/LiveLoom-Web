/**
 * 点阵（活动热力图）的纯计算：把「哪些天有直播」摆成 GitHub 贡献图那样的
 * 「周为列、星期为行」的格子，并算出每个格子的亮度档位。
 *
 * 与 GitHub 一致的口径：
 * - 一列是一周，行是周一…周日；
 * - 最后一天所在的周是最后一列，这一列里超出 endDay 的格子留空；
 * - 亮度按「这一天开了几场」分 5 档（0 场不点亮）。
 */
import type { StreamerDay } from "@/lib/api"

/** `YYYY-MM-DD` → 距 1970-01-01 的天数。只做日历运算，不涉及时区。 */
export function dayIndex(day: string): number {
  const [year, month, date] = day.split("-").map(Number)
  return Math.floor(Date.UTC(year, month - 1, date) / 86_400_000)
}

/** 天数 → `YYYY-MM-DD`。 */
export function dayFromIndex(index: number): string {
  return new Date(index * 86_400_000).toISOString().slice(0, 10)
}

/** 这一天是星期几：0 = 周一 … 6 = 周日（GitHub 的排列方式）。 */
export function weekdayIndex(day: string): number {
  // JS 的 getUTCDay 是 0 = 周日，转成 0 = 周一
  return (new Date(dayIndex(day) * 86_400_000).getUTCDay() + 6) % 7
}

/** 一个格子。`day` 为 null 表示这一格不在这段范围内（点阵首尾的补白）。 */
export interface HeatCell {
  day: string | null
  /** 这一天开了几场；0 表示没直播。 */
  sessions: number
  events: number
  watched: number
  /** 亮度档位 0–4，0 是「没直播」。 */
  level: 0 | 1 | 2 | 3 | 4
}

/** 月历里的一个格子。`inRange` 为 false 表示不在可筛选的活跃度时间段内。 */
export interface MonthCell extends HeatCell {
  dayNumber: number | null
  inRange: boolean
}

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/** `"YYYY-MM"` → `"YYYY年M月"`。 */
export function formatMonthTitle(month: string): string {
  const [year, monthNumber] = month.split("-").map(Number)
  if (!Number.isFinite(year) || !Number.isFinite(monthNumber)) return month
  return `${year}年${monthNumber}月`
}

/** `"YYYY-MM"` → 该月首尾闭区间。 */
export function monthRange(month: string): { from: string; to: string } {
  const [year, monthNumber] = month.split("-").map(Number)
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return {
    from: `${year}-${pad2(monthNumber)}-01`,
    to: `${year}-${pad2(monthNumber)}-${pad2(lastDay)}`,
  }
}

/** 判断区间是否正好等于某个自然月的首尾；命中则返回 `"YYYY-MM"`。 */
export function isFullMonthRange(dates?: { from: string; to: string }): string | undefined {
  if (!dates) return undefined
  const month = dates.from.slice(0, 7)
  if (month.length !== 7 || dates.to.slice(0, 7) !== month) return undefined
  const full = monthRange(month)
  return dates.from === full.from && dates.to === full.to ? month : undefined
}

/** `"YYYY-MM"` 按月偏移，返回新的 `"YYYY-MM"`。 */
export function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number)
  const shifted = new Date(Date.UTC(year, monthNumber - 1 + delta, 1))
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}`
}

/** 把 `"YYYY-MM"` 限制在 `[minMonth, maxMonth]` 闭区间内。 */
export function clampMonth(month: string, minMonth: string, maxMonth: string): string {
  if (month < minMonth) return minMonth
  if (month > maxMonth) return maxMonth
  return month
}

/** 按周一…周日构建单月日历网格（补齐首尾空位至 7 的倍数）。 */
export function buildMonthGrid(
  month: string,
  startDay: string,
  endDay: string,
  activity: readonly StreamerDay[],
): MonthCell[] {
  const [year, monthNumber] = month.split("-").map(Number)
  if (!Number.isFinite(year) || !Number.isFinite(monthNumber) || monthNumber < 1 || monthNumber > 12) {
    return []
  }

  const byDay = new Map(activity.map((entry) => [entry.day, entry]))
  const { from, to } = monthRange(month)
  const lastDay = Number(to.slice(8, 10))
  const leadingEmpty = weekdayIndex(from)
  const cells: MonthCell[] = []

  for (let i = 0; i < leadingEmpty; i += 1) {
    cells.push({
      day: null,
      dayNumber: null,
      inRange: false,
      sessions: 0,
      events: 0,
      watched: 0,
      level: 0,
    })
  }

  for (let dayNumber = 1; dayNumber <= lastDay; dayNumber += 1) {
    const day = `${year}-${pad2(monthNumber)}-${pad2(dayNumber)}`
    const inRange = day >= startDay && day <= endDay
    const entry = inRange ? byDay.get(day) : undefined
    const sessions = entry?.sessions ?? 0
    cells.push({
      day,
      dayNumber,
      inRange,
      sessions,
      events: entry?.events ?? 0,
      watched: entry?.watched ?? 0,
      level: inRange ? levels[sessions > 4 ? 4 : sessions] : 0,
    })
  }

  const trailingEmpty = (7 - (cells.length % 7)) % 7
  for (let i = 0; i < trailingEmpty; i += 1) {
    cells.push({
      day: null,
      dayNumber: null,
      inRange: false,
      sessions: 0,
      events: 0,
      watched: 0,
      level: 0,
    })
  }

  return cells
}

/** 单月活跃度说明文字：有直播的天数与场次总数。 */
export function describeMonthActivity(month: string, activity: readonly StreamerDay[]): string {
  const prefix = `${month}-`
  const entries = activity.filter((entry) => entry.day.startsWith(prefix))
  const active = activeDayCount(entries)
  const sessions = entries.reduce((sum, entry) => sum + entry.sessions, 0)
  const title = formatMonthTitle(month)
  if (active === 0) return `${title}没有直播记录。`
  return `${title}有 ${active} 天在直播，共 ${sessions} 场。`
}

/**
 * 把活跃度按周排成列。
 *
 * 亮度分档按「这一天开了几场」而不是事件数：点阵表达的是「来没来、来了几次」，
 * 事件数受弹幕热度影响太大，同一天的不同场次之间会互相淹没。
 * 1 场是最低档；2、3 场各升一档；4 场及以上封顶。
 */
export function buildHeatmap(
  startDay: string,
  endDay: string,
  activity: readonly StreamerDay[],
): { weeks: HeatCell[][]; monthLabels: { week: number; label: string }[] } {
  const start = dayIndex(startDay)
  const end = dayIndex(endDay)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return { weeks: [], monthLabels: [] }
  }

  const byDay = new Map(activity.map((entry) => [entry.day, entry]))

  // 起点退回那一周的周一，终点推到那一周的周日，这样每一列都是完整的一周
  const gridStart = start - weekdayIndex(startDay)
  const gridEnd = end + (6 - weekdayIndex(endDay))
  const cells: HeatCell[] = []
  for (let index = gridStart; index <= gridEnd; index += 1) {
    // 首尾补白：不在 [startDay, endDay] 这一段的格子不画
    if (index < start || index > end) {
      cells.push({ day: null, sessions: 0, events: 0, watched: 0, level: 0 })
      continue
    }
    const day = dayFromIndex(index)
    const entry = byDay.get(day)
    const sessions = entry?.sessions ?? 0
    cells.push({
      day,
      sessions,
      events: entry?.events ?? 0,
      watched: entry?.watched ?? 0,
      level: levels[sessions > 4 ? 4 : sessions],
    })
  }

  const weeks: HeatCell[][] = []
  for (let index = 0; index < cells.length; index += 7) {
    weeks.push(cells.slice(index, index + 7))
  }

  // 每个月份占两列，末月不足两列时让标签靠右。首月只有一周时优先标下一个月。
  const monthLabels: { week: number; label: string }[] = []
  let lastMonth = ""
  weeks.forEach((week, weekIndex) => {
    const last = week.filter((cell) => cell.day !== null).at(-1)
    if (!last?.day) return
    const month = last.day.slice(0, 7)
    if (month === lastMonth) return
    lastMonth = month
    const column = Math.min(weekIndex, Math.max(0, weeks.length - 2))
    const previous = monthLabels.at(-1)
    if (previous && column - previous.week < 2) monthLabels.pop()
    monthLabels.push({ week: column, label: `${Number(month.slice(5))}月` })
  })

  return { weeks, monthLabels }
}

const levels = [0, 1, 2, 3, 4] as const

/** 点阵里一共多少天有直播。 */
export function activeDayCount(activity: readonly StreamerDay[]): number {
  return activity.filter((entry) => entry.sessions > 0).length
}

/** 点阵的说明文字：有直播的天数与场次总数。 */
export function describeActivity(activity: readonly StreamerDay[], days: number): string {
  const active = activeDayCount(activity)
  const sessions = activity.reduce((sum, entry) => sum + entry.sessions, 0)
  if (active === 0) return `最近 ${days} 天没有直播记录。`
  return `最近 ${days} 天里，有 ${active} 天在直播，共 ${sessions} 场。`
}

/** 鼠标停在某一格上时的文案：日期 + 这一天的情况。 */
export function describeDay(cell: Pick<HeatCell, "day" | "sessions" | "events">): string {
  if (!cell.day) return ""
  const label = `${cell.day} 周${"一二三四五六日"[weekdayIndex(cell.day)]}`
  if (cell.sessions === 0) return `${label} · 没有直播，0 条事件`
  return `${label} · ${cell.sessions} 场，${cell.events.toLocaleString("zh-CN")} 条事件`
}
