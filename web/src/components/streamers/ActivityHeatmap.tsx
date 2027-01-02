import { ChromeButton, SegmentedControl } from "@/components/glass"
import type { StreamerDay } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react"
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"
import {
  buildHeatmap,
  buildMonthGrid,
  clampMonth,
  describeActivity,
  describeDay,
  describeMonthActivity,
  formatMonthTitle,
  isFullMonthRange,
  monthRange,
  shiftMonth,
} from "./heatmap"
import type { SessionDates } from "./range-values"

const LEVELS = [
  { label: "0", color: "bg-fill" },
  { label: "1", color: "bg-tint/20" },
  { label: "2", color: "bg-tint/40" },
  { label: "3", color: "bg-tint/70" },
  { label: "4+", color: "bg-tint" },
]

const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]
const WEEKDAYS_SHORT = ["一", "二", "三", "四", "五", "六", "日"]

const VIEW_OPTIONS = [
  { value: "month", label: "月历" },
  { value: "year", label: "年历" },
] as const

type CalendarView = (typeof VIEW_OPTIONS)[number]["value"]

export interface ActivityHeatmapProps {
  startDay: string
  endDay: string
  days: number
  activity: StreamerDay[]
  dates?: SessionDates
  onDatesChange: (dates?: SessionDates) => void
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
}

interface YearGridProps {
  startDay: string
  endDay: string
  days: number
  activity: StreamerDay[]
  selectedDay?: string
  onDayChange: (day: string | undefined) => void
  onPreview: (label: string | null) => void
}

// 信息栏随指针移动时，整年的按钮无需重新渲染。
const ActivityGrid = memo(function ActivityGrid({
  startDay, endDay, days, activity, selectedDay, onDayChange, onPreview,
}: YearGridProps) {
  const { weeks, monthLabels } = useMemo(
    () => buildHeatmap(startDay, endDay, activity),
    [startDay, endDay, activity],
  )
  const viewport = useRef<HTMLDivElement>(null)
  const anchor = selectedDay && selectedDay >= startDay && selectedDay <= endDay ? selectedDay : endDay
  const [focused, setFocused] = useState<string>()

  // 首次进入或容器变窄时显示最新日期。取消筛选时保留用户当前的滚动位置。
  const lastWidth = useRef(0)
  useLayoutEffect(() => {
    const scroll = viewport.current
    if (!scroll) return
    const reveal = () => {
      const resized = lastWidth.current !== scroll.clientWidth
      lastWidth.current = scroll.clientWidth
      const target = scroll.querySelector<HTMLButtonElement>("[aria-pressed=true]")
      if (!target) {
        if (resized) scroll.scrollLeft = scroll.scrollWidth
        return
      }
      const cell = target.getBoundingClientRect()
      const bounds = scroll.getBoundingClientRect()
      if (cell.left < bounds.left || cell.right > bounds.right) {
        scroll.scrollLeft += cell.left - bounds.left - (bounds.width - cell.width) / 2
      }
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [selectedDay, weeks])

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const buttons = viewport.current?.querySelectorAll("button")
    if (!buttons) return
    const index = Array.from(buttons).indexOf(event.currentTarget)
    const positions: Record<string, number> = {
      ArrowUp: index - 1,
      ArrowDown: index + 1,
      ArrowLeft: index - 7,
      ArrowRight: index + 7,
      Home: 0,
      End: buttons.length - 1,
    }
    const next = positions[event.key]
    if (next === undefined) return
    event.preventDefault()
    buttons[next]?.focus()
  }

  if (!weeks.length) return null
  return (
    <div
      className="mt-3 grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-subhead font-medium text-label-secondary [container-type:inline-size] [--min-week:1.75rem] md:[--min-week:1.1875rem]"
      style={{ "--week-width": `max(var(--min-week), (100cqi - 2.5rem) / ${weeks.length})` } as CSSProperties}
    >
      <div className="pt-7" aria-hidden="true">
        {WEEKDAYS.map((label) => (
          <div key={label} className="flex h-[var(--week-width)] items-center whitespace-nowrap leading-none">
            {label}
          </div>
        ))}
      </div>
      <div
        ref={viewport}
        role="group"
        aria-label={`最近 ${days} 天的直播活跃度，每天一格`}
        className="relative overflow-x-auto overscroll-x-contain"
        onMouseLeave={() => onPreview(null)}
        onBlur={() => {
          setFocused(undefined)
          onPreview(null)
        }}
      >
        <div
          className="grid"
          style={{ gridTemplateColumns: `repeat(${weeks.length}, var(--week-width))` }}
        >
          {monthLabels.map(({ week, label }) => (
            <span
              key={week}
              aria-hidden="true"
              className="row-start-1 h-7 whitespace-nowrap pl-0.5"
              style={{ gridColumn: `${week + 1} / span 2` }}
            >
              {label}
            </span>
          ))}
          {weeks.map((week, index) => (
            <div key={index} className="row-start-2">
              {week.map((cell, row) => {
                const day = cell.day
                if (!day) return <div key={row} className="aspect-square" aria-hidden="true" />
                const label = describeDay(cell)
                const selected = day === selectedDay
                return (
                  <button
                    key={day}
                    type="button"
                    aria-label={label}
                    aria-pressed={selected}
                    tabIndex={day === (focused ?? anchor) ? 0 : -1}
                    onKeyDown={move}
                    onMouseEnter={() => onPreview(label)}
                    onFocus={() => {
                      setFocused(day)
                      onPreview(label)
                    }}
                    onClick={() => onDayChange(selected ? undefined : day)}
                    className="group block aspect-square w-full cursor-pointer p-0.5 focus-visible:outline-none"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "flex size-full items-center justify-center rounded-[3px]",
                        "group-hover:outline group-hover:outline-label group-focus-visible:outline-2 group-focus-visible:outline-ring",
                        selected && "outline-2 outline-offset-1 outline-label",
                        LEVELS[cell.level].color,
                      )}
                    >
                      {selected && (
                        <Check
                          className={cn("size-4/5", cell.level >= 3 ? "text-background" : "text-label")}
                          strokeWidth={3}
                        />
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
})

interface MonthGridProps {
  month: string
  startDay: string
  endDay: string
  activity: StreamerDay[]
  dates?: SessionDates
  selectedDay?: string
  onDayChange: (day: string | undefined) => void
  onPreview: (label: string | null) => void
}

const MonthGrid = memo(function MonthGrid({
  month, startDay, endDay, activity, dates, selectedDay, onDayChange, onPreview,
}: MonthGridProps) {
  const cells = useMemo(
    () => buildMonthGrid(month, startDay, endDay, activity),
    [month, startDay, endDay, activity],
  )
  const container = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState<string>()

  const anchor = useMemo(() => {
    const validDays = cells.filter((cell) => cell.day && cell.inRange).map((cell) => cell.day as string)
    if (selectedDay && validDays.includes(selectedDay)) return selectedDay
    return validDays.at(-1)
  }, [cells, selectedDay])

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const buttons = container.current?.querySelectorAll("button")
    if (!buttons) return
    const index = Array.from(buttons).indexOf(event.currentTarget)
    const positions: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - 7,
      ArrowDown: index + 7,
      Home: 0,
      End: buttons.length - 1,
    }
    const next = positions[event.key]
    if (next === undefined) return
    event.preventDefault()
    buttons[next]?.focus()
  }

  if (!cells.length) return null

  return (
    <div>
      <div className="mb-1.5 grid grid-cols-7 gap-1 text-center text-footnote font-medium text-label-tertiary" aria-hidden="true">
        {WEEKDAYS_SHORT.map((label) => (
          <div key={label}>{label}</div>
        ))}
      </div>
      <div
        ref={container}
        role="group"
        aria-label={`${formatMonthTitle(month)}直播活跃度，每天一格`}
        className="grid grid-cols-7 gap-1"
        onMouseLeave={() => onPreview(null)}
        onBlur={() => {
          setFocused(undefined)
          onPreview(null)
        }}
      >
        {cells.map((cell, index) => {
          const day = cell.day
          if (!day || cell.dayNumber === null) {
            return <div key={`empty-${index}`} className="h-11" aria-hidden="true" />
          }
          if (!cell.inRange) {
            return (
              <div
                key={day}
                aria-hidden="true"
                className="flex h-11 flex-col items-center justify-center rounded-md bg-fill/40 text-footnote tabular-nums text-label-tertiary opacity-35"
              >
                {cell.dayNumber}
              </div>
            )
          }
          const label = describeDay(cell)
          const selected = day === selectedDay
          const inSelectedRange = Boolean(
            dates && !selectedDay && day >= dates.from && day <= dates.to,
          )
          const isFocusedTarget = day === (focused ?? anchor)
          return (
            <button
              key={day}
              type="button"
              aria-label={label}
              aria-pressed={selected}
              tabIndex={isFocusedTarget ? 0 : -1}
              onKeyDown={move}
              onMouseEnter={() => onPreview(label)}
              onFocus={() => {
                setFocused(day)
                onPreview(label)
              }}
              onClick={() => onDayChange(selected ? undefined : day)}
              className={cn(
                "flex h-11 cursor-pointer flex-col items-center justify-center rounded-md tabular-nums",
                "hover:outline hover:outline-label focus-visible:outline-2 focus-visible:outline-ring",
                selected && "outline-2 outline-offset-1 outline-label",
                inSelectedRange && "ring-1 ring-inset ring-tint/70",
                LEVELS[cell.level].color,
                cell.level >= 3 ? "text-background" : "text-label",
              )}
            >
              <span className="text-footnote font-medium leading-none">{cell.dayNumber}</span>
              {cell.sessions > 0 && (
                <span
                  className={cn(
                    "mt-0.5 text-[11px] leading-none",
                    cell.level >= 3 ? "text-background/90" : "text-label-secondary",
                  )}
                >
                  {cell.sessions}场
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
})

function ActivityLegend() {
  return (
    <div className="flex flex-wrap items-center gap-2 text-footnote tabular-nums text-label-secondary sm:gap-3">
      每日开播场次
      {LEVELS.map(({ label, color }) => (
        <span key={label} className="flex items-center gap-1">
          <span aria-hidden="true" className={cn("size-3.5 rounded-[3px]", color)} />
          {label}
        </span>
      ))}
    </div>
  )
}

export function ActivityHeatmap(props: ActivityHeatmapProps) {
  const {
    startDay,
    endDay,
    dates,
    expanded: controlledExpanded,
    onExpandedChange,
    onDatesChange,
  } = props
  const headingId = useId()
  const panelId = useId()
  const [internalExpanded, setInternalExpanded] = useState(false)
  const [view, setView] = useState<CalendarView>("month")

  const expanded = controlledExpanded ?? internalExpanded
  const setExpanded = (next: boolean) => {
    if (controlledExpanded === undefined) setInternalExpanded(next)
    onExpandedChange?.(next)
  }

  const minMonth = startDay.slice(0, 7)
  const maxMonth = endDay.slice(0, 7)
  const datesKey = dates ? `${dates.from}:${dates.to}` : ""
  const [monthState, setMonthState] = useState<{ key: string; month: string | null }>({
    key: datesKey,
    month: null,
  })
  const manualMonth = monthState.key === datesKey ? monthState.month : null
  const anchorMonth = dates?.from.slice(0, 7) ?? maxMonth
  const activeMonth = clampMonth(manualMonth ?? anchorMonth, minMonth, maxMonth)
  const selectedMonth = isFullMonthRange(dates)

  const handleMonthStep = (delta: number) => {
    const nextMonth = clampMonth(shiftMonth(activeMonth, delta), minMonth, maxMonth)
    if (nextMonth === activeMonth) return
    if (selectedMonth) {
      onDatesChange(monthRange(nextMonth))
    } else {
      setMonthState({ key: datesKey, month: nextMonth })
    }
  }

  const handleViewChange = (next: CalendarView) => {
    setView(next)
    if (!expanded) setExpanded(true)
  }

  const spanText = view === "month"
    ? formatMonthTitle(activeMonth)
    : `${startDay} 至 ${endDay}`

  return (
    <section aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="min-w-0 flex-1">
          <button
            type="button"
            aria-labelledby={headingId}
            aria-expanded={expanded}
            aria-controls={panelId}
            onClick={() => setExpanded(!expanded)}
            className="group flex w-full cursor-pointer items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span id={headingId} className="text-subhead font-semibold text-label-secondary transition-colors group-hover:text-label">直播活跃度</span>
              <span className={cn("text-footnote tabular-nums text-label-secondary", !expanded && "hidden sm:inline")}>
                {spanText}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className="size-4 shrink-0 text-label-secondary group-hover:text-tint group-aria-expanded:rotate-180 motion-safe:transition-transform"
            />
          </button>
        </h2>
        <SegmentedControl
          aria-label="活跃度视图"
          mode="buttons"
          size="sm"
          options={VIEW_OPTIONS}
          value={view}
          onChange={handleViewChange}
        />
      </div>
      <div id={panelId} hidden={!expanded}>
        {expanded && (
          <ActivityDetails
            {...props}
            view={view}
            activeMonth={activeMonth}
            minMonth={minMonth}
            maxMonth={maxMonth}
            selectedMonth={selectedMonth}
            onMonthStep={handleMonthStep}
          />
        )}
      </div>
    </section>
  )
}

interface ActivityDetailsProps extends ActivityHeatmapProps {
  view: CalendarView
  activeMonth: string
  minMonth: string
  maxMonth: string
  selectedMonth?: string
  onMonthStep: (delta: number) => void
}

function ActivityDetails({
  startDay,
  endDay,
  days,
  activity,
  dates,
  onDatesChange,
  view,
  activeMonth,
  minMonth,
  maxMonth,
  selectedMonth,
  onMonthStep,
}: ActivityDetailsProps) {
  const [preview, setPreview] = useState<string | null>(null)
  const selectedDay = dates && dates.from === dates.to ? dates.from : undefined
  const selectedEntry = selectedDay ? activity.find((entry) => entry.day === selectedDay) : undefined

  let selection: string | null = null
  if (selectedDay) {
    selection = selectedDay >= startDay && selectedDay <= endDay
      ? describeDay(selectedEntry ?? { day: selectedDay, sessions: 0, events: 0 })
      : `已筛选 ${selectedDay}`
  } else if (selectedMonth) {
    selection = `已筛选 ${formatMonthTitle(selectedMonth)} 整月场次`
  } else if (dates) {
    selection = `已筛选 ${dates.from} 至 ${dates.to}`
  }

  const handleDayChange = (day: string | undefined) => {
    onDatesChange(day ? { from: day, to: day } : undefined)
  }

  if (view === "month") {
    const isActiveMonthSelected = selectedMonth === activeMonth
    return (
      <div className="mt-3 grid gap-4 md:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] md:items-start">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <ChromeButton
                size="sm"
                variant="bare"
                icon={<ChevronLeft />}
                aria-label="上个月"
                disabled={activeMonth <= minMonth}
                onClick={() => onMonthStep(-1)}
              />
              <span className="min-w-24 text-center text-subhead font-medium tabular-nums text-label">
                {formatMonthTitle(activeMonth)}
              </span>
              <ChromeButton
                size="sm"
                variant="bare"
                icon={<ChevronRight />}
                aria-label="下个月"
                disabled={activeMonth >= maxMonth}
                onClick={() => onMonthStep(1)}
              />
            </div>
            <ChromeButton
              size="sm"
              variant={isActiveMonthSelected ? "filled" : "plain"}
              aria-pressed={isActiveMonthSelected}
              onClick={() => onDatesChange(isActiveMonthSelected ? undefined : monthRange(activeMonth))}
            >
              {isActiveMonthSelected ? "已选整月" : "看整月"}
            </ChromeButton>
          </div>
          <MonthGrid
            month={activeMonth}
            startDay={startDay}
            endDay={endDay}
            activity={activity}
            dates={dates}
            selectedDay={selectedDay}
            onDayChange={handleDayChange}
            onPreview={setPreview}
          />
        </div>
        <div className="flex flex-col gap-3 md:pt-9">
          <p className="text-footnote text-label-secondary">{describeMonthActivity(activeMonth, activity)}</p>
          <div className="flex min-h-6 items-center gap-2">
            <CalendarDays className="hidden size-4 shrink-0 text-label-secondary sm:block" aria-hidden="true" />
            <p className="text-footnote font-medium tabular-nums text-label sm:text-subhead" aria-live="polite">
              {preview ?? selection ?? "点击日期看当天，或点「看整月」查看整月场次"}
            </p>
          </div>
          <ActivityLegend />
        </div>
      </div>
    )
  }

  return (
    <>
      <p className="mt-1 text-footnote text-label-secondary">{describeActivity(activity, days)}</p>
      <ActivityGrid
        startDay={startDay}
        endDay={endDay}
        days={days}
        activity={activity}
        selectedDay={selectedDay}
        onDayChange={handleDayChange}
        onPreview={setPreview}
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <div className="flex min-h-6 items-center gap-2">
          <CalendarDays className="hidden size-4 text-label-secondary sm:block" aria-hidden="true" />
          <p className="text-footnote font-medium tabular-nums text-label sm:text-subhead" aria-live="polite">
            {preview ?? selection ?? "点击日期筛选直播场次"}
          </p>
        </div>
        <ActivityLegend />
      </div>
    </>
  )
}
