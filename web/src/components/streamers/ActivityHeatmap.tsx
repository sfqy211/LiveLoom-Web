import type { StreamerDay } from "@/lib/api"
import { cn } from "@/lib/utils"
import { CalendarDays, Check, ChevronDown } from "lucide-react"
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"
import { buildHeatmap, describeActivity, describeDay } from "./heatmap"

const LEVELS = [
  { label: "0", color: "bg-fill" },
  { label: "1", color: "bg-tint/20" },
  { label: "2", color: "bg-tint/40" },
  { label: "3", color: "bg-tint/70" },
  { label: "4+", color: "bg-tint" },
]

const WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]

export interface ActivityHeatmapProps {
  startDay: string
  endDay: string
  days: number
  activity: StreamerDay[]
  selectedDay?: string
  onDayChange: (day: string | undefined) => void
}

interface GridProps extends ActivityHeatmapProps {
  onPreview: (label: string | null) => void
}

// 信息栏随指针移动时，整年的按钮无需重新渲染。
const ActivityGrid = memo(function ActivityGrid({
  startDay, endDay, days, activity, selectedDay, onDayChange, onPreview,
}: GridProps) {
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

export function ActivityHeatmap(props: ActivityHeatmapProps) {
  const headingId = useId()
  const panelId = useId()
  const [expanded, setExpanded] = useState(false)

  return (
    <section aria-labelledby={headingId}>
      <h2>
        <button
          type="button"
          aria-labelledby={headingId}
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded(open => !open)}
          className="group flex w-full cursor-pointer items-center gap-3 rounded-md text-left focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="flex flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span id={headingId} className="text-title-3 text-label">直播活跃度</span>
            <span className={cn("text-footnote tabular-nums text-label-secondary", !expanded && "hidden sm:inline")}>
              {props.startDay} 至 {props.endDay}
            </span>
          </span>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-label-secondary group-hover:text-tint group-aria-expanded:rotate-180 motion-safe:transition-transform" />
        </button>
      </h2>
      <div id={panelId} hidden={!expanded}>
        {expanded && <ActivityDetails {...props} />}
      </div>
    </section>
  )
}

function ActivityDetails(props: ActivityHeatmapProps) {
  const { startDay, endDay, days, activity, selectedDay } = props
  const [preview, setPreview] = useState<string | null>(null)
  const selected = activity.find((entry) => entry.day === selectedDay)
  const selection = selectedDay && selectedDay >= startDay && selectedDay <= endDay
    ? describeDay(selected ?? { day: selectedDay, sessions: 0, events: 0 })
    : null

  return (
    <>
      <p className="mt-1 text-footnote text-label-secondary">{describeActivity(activity, days)}</p>
      <ActivityGrid {...props} onPreview={setPreview} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <div className="flex min-h-6 items-center gap-2">
          <CalendarDays className="hidden size-4 text-label-secondary sm:block" aria-hidden="true" />
          <p className="text-footnote font-medium tabular-nums text-label sm:text-subhead" aria-live="polite">
            {preview ?? selection ?? "点击日期筛选直播场次"}
          </p>
        </div>
        <div className="flex items-center gap-2 text-footnote tabular-nums text-label-secondary sm:gap-3">
          每日开播场次
          {LEVELS.map(({ label, color }) => (
            <span key={label} className="flex items-center gap-1">
              <span aria-hidden="true" className={cn("size-3.5 rounded-[3px]", color)} />
              {label}
            </span>
          ))}
        </div>
      </div>
    </>
  )
}
