import { formatMonthTitle, isFullMonthRange } from "./heatmap"

export const RANGE_OPTIONS = [
  { value: "7", label: "7 天" },
  { value: "30", label: "30 天" },
] as const

export type RangeValue = (typeof RANGE_OPTIONS)[number]["value"]
export type SessionDates = { from: string; to: string }

/** 以最后一场开播日为终点，包含当天。 */
export function rangeFrom(endDay: string, range: RangeValue): string | undefined {
  const end = Date.parse(`${endDay}T00:00:00Z`)
  if (Number.isNaN(end)) return undefined
  return new Date(end - (Number(range) - 1) * 86_400_000).toISOString().slice(0, 10)
}

/** 筛选栏里当前日期/月/区间的显示文案。 */
export function formatDateFilterLabel(dates: SessionDates): string {
  if (dates.from === dates.to) return dates.from
  const fullMonth = isFullMonthRange(dates)
  if (fullMonth) return formatMonthTitle(fullMonth)
  return `${dates.from} 至 ${dates.to}`
}
