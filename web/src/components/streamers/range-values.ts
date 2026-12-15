/** 场次列表的时间范围。`all` 表示不限日期。 */
export const RANGE_OPTIONS = [
  { value: "7", label: "7 天" },
  { value: "30", label: "30 天" },
  { value: "60", label: "60 天" },
  { value: "180", label: "180 天" },
  { value: "365", label: "365 天" },
  { value: "all", label: "全部" },
] as const

export type RangeValue = (typeof RANGE_OPTIONS)[number]["value"]

/** 范围的天数；`all` 返回 null。 */
export function rangeDays(range: RangeValue): number | null {
  return range === "all" ? null : Number(range)
}

/**
 * 从「最后一场开播那天」往回算范围的起点。
 *
 * 锚点是最后一场而不是今天：归档停更时，选「近 7 天」看到的仍然是他真实活跃的
 * 最后一周，而不是一段空白。起点叫 `from`，上界靠 `to` 再传一次。
 */
export function rangeFrom(endDay: string, range: RangeValue): string | undefined {
  const days = rangeDays(range)
  if (days === null) return undefined
  const end = Date.parse(`${endDay}T00:00:00Z`)
  if (Number.isNaN(end)) return undefined
  return new Date(end - (days - 1) * 86_400_000).toISOString().slice(0, 10)
}
