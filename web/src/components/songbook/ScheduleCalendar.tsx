import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { Music2 } from "lucide-react"
import { useMemo, useRef, useState, type KeyboardEvent } from "react"
import type { SongbookCalendarSession } from "@/lib/api"
import { cn } from "@/lib/utils"
import { daysInMonth, describeCalendarDay, firstWeekday, loadedAtMs, monthLabel } from "./songbook-copy"

export interface ScheduleCalendarProps {
  /** 北京时间 YYYY-MM。 */
  month: string
  /** 这个月里有场次的日期 → 场次列表。 */
  byDay: ReadonlyMap<string, ReadonlyArray<SongbookCalendarSession>>
  /** 高亮的日期：URL 上选中的，或默认的最近一个有场次的日期。 */
  selectedDay?: string
  onSelectDay: (day: string | undefined) => void
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"]

/** 页面加载那一天的北京时间日期（YYYY-MM-DD）。只用来给「今天」描个边。 */
const TODAY = formatArchiveDay(loadedAtMs)

/**
 * 月历：周一开头，每天一格。有场次的日期是按钮（可点选），显示场次数和「有演唱」；
 * 没有场次的日期只是数字。只有有场次的格子进 Tab 顺序（游标停在其中一个上），
 * 方向键在它们之间移动：左右是前后一个有场次的日期，上下是隔一周的那个。
 */
export function ScheduleCalendar({ month, byDay, selectedDay, onSelectDay }: ScheduleCalendarProps) {
  const [focused, setFocused] = useState<string>()
  const grid = useRef<HTMLDivElement>(null)

  const { cells, liveDays } = useMemo(() => {
    const count = daysInMonth(month)
    const lead = firstWeekday(month)
    const dates = Array.from({ length: count }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`)
    return {
      cells: [...Array.from({ length: lead }, () => null), ...dates] as Array<string | null>,
      liveDays: [...byDay.keys()].sort(),
    }
  }, [month, byDay])

  const anchor = focused ?? (selectedDay && liveDays.includes(selectedDay) ? selectedDay : liveDays.at(-1))

  function move(event: KeyboardEvent<HTMLButtonElement>, day: string) {
    const index = liveDays.indexOf(day)
    if (index < 0) return
    const number = Number(day.slice(8))
    let next: number | undefined
    switch (event.key) {
      case "ArrowRight": next = index + 1; break
      case "ArrowLeft": next = index - 1; break
      case "ArrowDown": next = liveDays.findIndex((candidate) => Number(candidate.slice(8)) >= number + 7); break
      case "ArrowUp": {
        for (let i = index - 1; i >= 0; i -= 1) {
          if (Number(liveDays[i].slice(8)) <= number - 7) { next = i; break }
        }
        break
      }
      case "Home": next = 0; break
      case "End": next = liveDays.length - 1; break
      default: return
    }
    if (next === undefined || next < 0 || next >= liveDays.length || next === index) return
    event.preventDefault()
    grid.current?.querySelectorAll<HTMLButtonElement>("button[data-day]")[next]?.focus()
  }

  return (
    <div
      ref={grid}
      role="group"
      aria-label={`${monthLabel(month)}的日程，每天一格`}
      className="grid grid-cols-7 gap-1 text-center"
    >
      {WEEKDAYS.map((weekday) => (
        <div key={weekday} aria-hidden="true" className="pb-1 text-caption text-label-secondary">周{weekday}</div>
      ))}
      {cells.map((day, index) => {
        if (!day) return <div key={`lead-${index}`} aria-hidden="true" />
        const sessions = byDay.get(day)
        const number = Number(day.slice(8))
        if (!sessions) {
          return (
            <div key={day} aria-hidden="true" className="min-h-14 rounded-lg px-1.5 py-1 text-left text-subhead tabular-nums text-label-disabled sm:min-h-16">
              {number}
            </div>
          )
        }
        const selected = day === selectedDay
        const singing = sessions.some((session) => session.song_count > 0)
        return (
          <button
            key={day}
            type="button"
            data-day={day}
            aria-label={describeCalendarDay(day, sessions)}
            aria-pressed={selected}
            tabIndex={day === anchor ? 0 : -1}
            onKeyDown={(event) => move(event, day)}
            onFocus={() => setFocused(day)}
            onBlur={() => setFocused(undefined)}
            onClick={() => onSelectDay(selected ? undefined : day)}
            className={cn(
              "flex min-h-14 cursor-pointer flex-col items-start rounded-lg border px-1.5 py-1 text-left transition-colors focus-visible:outline-tint sm:min-h-16",
              selected ? "border-tint/70 bg-row-active" : "border-transparent hover:bg-row-hover",
              day === TODAY && !selected && "border-separator",
            )}
          >
            <span className="text-subhead font-medium tabular-nums text-label">{number}</span>
            <span className="mt-auto flex w-full flex-wrap items-center gap-x-1 text-caption tabular-nums text-label-secondary">
              <span>{sessions.length} 场</span>
              {singing && (
                <span className="inline-flex items-center gap-0.5 text-tint">
                  <Music2 className="size-3" aria-hidden="true" />
                  <span className="hidden sm:inline">有演唱</span>
                </span>
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
