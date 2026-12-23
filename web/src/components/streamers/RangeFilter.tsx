import { DatePicker, SegmentedControl } from "@/components/glass"
import { RANGE_OPTIONS, type RangeValue, type SessionDates } from "./range-values"

export interface RangeFilterProps {
  range: RangeValue
  onRangeChange: (range: RangeValue) => void
  dates?: SessionDates
  onDatesChange: (dates?: SessionDates) => void
}

export function RangeFilter({ range, onRangeChange, dates, onDatesChange }: RangeFilterProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        aria-label="按时间段筛选场次"
        mode="buttons"
        size="sm"
        options={RANGE_OPTIONS}
        value={dates ? undefined : range}
        onChange={onRangeChange}
      />
      <DatePicker
        range
        value={dates?.from}
        end={dates?.to}
        onChange={(from, to) => onDatesChange(from && to ? { from, to } : undefined)}
      />
      {!dates && <span className="text-footnote text-label-tertiary">截至最后一场开播日</span>}
    </div>
  )
}
