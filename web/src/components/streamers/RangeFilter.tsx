import { ChromeButton, SegmentedControl } from "@/components/glass"
import { CalendarDays, X } from "lucide-react"
import { formatDateFilterLabel, RANGE_OPTIONS, type RangeValue, type SessionDates } from "./range-values"

export interface RangeFilterProps {
  range: RangeValue
  onRangeChange: (range: RangeValue) => void
  dates?: SessionDates
  onDatesChange: (dates?: SessionDates) => void
  calendarOpen: boolean
  onToggleCalendar: () => void
}

export function RangeFilter({
  range,
  onRangeChange,
  dates,
  onDatesChange,
  calendarOpen,
  onToggleCalendar,
}: RangeFilterProps) {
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
      {dates ? (
        <div className="flex items-center gap-1">
          <ChromeButton
            size="sm"
            variant="filled"
            icon={<CalendarDays />}
            aria-expanded={calendarOpen}
            onClick={onToggleCalendar}
          >
            {formatDateFilterLabel(dates)}
          </ChromeButton>
          <ChromeButton
            size="sm"
            variant="plain"
            icon={<X />}
            aria-label="清除日期筛选"
            onClick={() => onDatesChange(undefined)}
          />
        </div>
      ) : (
        <ChromeButton
          size="sm"
          variant={calendarOpen ? "filled" : "plain"}
          icon={<CalendarDays />}
          aria-expanded={calendarOpen}
          onClick={onToggleCalendar}
        >
          按日历筛选
        </ChromeButton>
      )}
    </div>
  )
}
