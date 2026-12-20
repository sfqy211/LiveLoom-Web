import { ChromeButton, DatePicker, SegmentedControl } from "@/components/glass"
import { CalendarRange } from "lucide-react"
import { RANGE_OPTIONS, type RangeValue } from "./range-values"

export interface RangeFilterProps {
  /** 当前选中的范围。 */
  range: RangeValue
  onRangeChange: (range: RangeValue) => void
  /** 精确到某一天；有值时忽略范围。 */
  day: string | undefined
  onDayChange: (day: string | undefined) => void
}

/**
 * 场次列表的筛选条：近 N 天 + 精确到某一天。
 *
 * 两者是互斥的：选了具体日期就以那一天为准，范围按钮全部取消选中；
 * 点回范围就清掉具体日期。这样「我到底在看哪一段」永远只有一个答案。
 */
export function RangeFilter({ range, onRangeChange, day, onDayChange }: RangeFilterProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        aria-label="按时间段筛选场次"
        mode="buttons"
        size="sm"
        options={RANGE_OPTIONS}
        value={day ? undefined : range}
        onChange={(value) => {
          onDayChange(undefined)
          onRangeChange(value)
        }}
        className="range-control"
      />
      <DatePicker value={day} onChange={onDayChange} />
      {day ? (
        <ChromeButton size="sm" onClick={() => onDayChange(undefined)}>
          回到时间段
        </ChromeButton>
      ) : null}
      <span className="flex items-center gap-1.5 text-footnote text-label-tertiary">
        <CalendarRange className="size-4" aria-hidden="true" />
        {day ? "只看这一天" : `按最后一场开播日往前数 ${range === "all" ? "全部" : `${range} 天`}`}
      </span>
    </div>
  )
}
