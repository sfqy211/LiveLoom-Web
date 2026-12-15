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
import { formatDayLabel } from "@/lib/format"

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

  // 月份标签放在「每月的第一周」那一列。标签宽约 4 个字符（「12月」），
  // 而一格只有 13px，所以两列之间至少隔 4 周才写下一个，否则文字会叠在一起。
  // 最后一个月的标签如果紧贴右边界、放不下，也一并跳过。
  const monthLabels: { week: number; label: string }[] = []
  const MIN_WEEKS_BETWEEN_LABELS = 4
  let lastMonth = ""
  weeks.forEach((week, weekIndex) => {
    const first = week.find((cell): cell is HeatCell & { day: string } => cell.day !== null)
    if (!first) return
    const month = first.day.slice(0, 7)
    if (month === lastMonth) return
    lastMonth = month
    const previous = monthLabels[monthLabels.length - 1]
    if (previous && weekIndex - previous.week < MIN_WEEKS_BETWEEN_LABELS) return
    // 右边界放不下的不画：宁可少一个月份，也不要和旁边那个挤成一团
    if (weeks.length - weekIndex < 4) return
    monthLabels.push({ week: weekIndex, label: `${Number(month.slice(5))}月` })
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
export function describeDay(cell: HeatCell): string {
  if (!cell.day) return ""
  const label = formatDayLabel(cell.day)
  if (cell.sessions === 0) return `${label}：没有直播`
  return `${label}：${cell.sessions} 场，${cell.events.toLocaleString("zh-CN")} 条事件`
}
