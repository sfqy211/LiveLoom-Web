import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import { formatTime } from "@/lib/format"
import type { SessionDetail } from "@/lib/api"
import type { CategoryFilter } from "./session-format"

const MINUTE = 60_000
const MAX_BARS = 144

export interface TimeRange {
  fromMs: number
  toMs: number
}

interface Props {
  session: SessionDetail
  category: CategoryFilter
  atMs?: number
  range?: TimeRange
  onSeek: (time: number) => void
  onRange: (range: TimeRange) => void
}

interface Bar {
  count: number
  firstMs?: number
}

function buildTrack(session: SessionDetail, category: CategoryFilter) {
  const heat = session.heat ?? []
  const first = Math.min(session.live_start_ms, heat[0]?.first_ms ?? session.live_start_ms)
  const start = Math.floor(first / MINUTE) * MINUTE
  const end = Math.max(session.live_end_ms ?? session.observed_until_ms, heat.at(-1)?.first_ms ?? start, ...(session.songs ?? []).map(s => s.end_ms))
  const minutes = Math.max(1, Math.floor((end - start) / MINUTE) + 1)
  const step = Math.ceil(minutes / MAX_BARS) * MINUTE
  const bars = Array.from({ length: Math.ceil(minutes * MINUTE / step) }, (): Bar => ({ count: 0 }))
  for (const point of heat) {
    if (category !== "all" && point.category !== category) continue
    const bar = bars[Math.floor((point.first_ms - start) / step)]
    bar.firstMs ??= point.first_ms
    bar.count += point.count
  }
  return { start, step, bars, peak: Math.max(...bars.map((bar) => bar.count)) }
}

export function SessionHeat({ session, category, atMs, range, onSeek, onRange }: Props) {
  const metric = category === "all" && session.event_counts.chat > 0 ? "chat" : category
  const { bars, start, step, peak } = useMemo(() => buildTrack(session, metric), [session, metric])
  const [hover, setHover] = useState<number>()
  const drag = useRef<{ index: number; x: number } | null>(null)
  const [dragStart, setDragStart] = useState<number>()
  if (!peak && !session.songs?.length) return null

  const label = { all: "事件", chat: "弹幕", gift: "礼物", activity: "动态" }[metric]
  const selected = atMs === undefined ? -1 : Math.floor((atMs - start) / step)
  const timeAt = (index: number) => start + index * step
  const interval = (a: number, b: number) => ({
    fromMs: timeAt(Math.min(a, b)),
    toMs: timeAt(Math.max(a, b) + 1),
  })
  const brush = dragStart !== undefined && hover !== undefined ? interval(dragStart, hover) : undefined
  const visibleRange = brush ?? range
  const inside = (index: number) => !visibleRange ||
    (timeAt(index) < visibleRange.toMs && timeAt(index + 1) > visibleRange.fromMs)
  const current = hover ?? selected
  const format = (index: number) => formatTime(start + index * step, false)
  const describe = (index: number) => `${format(index)}–${format(index + 1)} · ${bars[index].count.toLocaleString("zh-CN")} 条`
  const indexAt = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const index = Math.floor((event.clientX - rect.left) / rect.width * bars.length)
    return Math.min(bars.length - 1, Math.max(0, index))
  }

  function seek(index: number, direction = 1) {
    if (!inside(index)) return
    // 空白时段优先向后找记录，尾部空白回落到最后一条有记录的柱。
    let target = index
    while (bars[target] && inside(target) && !bars[target].count) target += direction
    if (!bars[target] || !inside(target)) {
      target = index
      while (bars[target] && inside(target) && !bars[target].count) target -= direction
    }
    const time = bars[target]?.firstMs
    if (time !== undefined && inside(target)) onSeek(time)
  }

  function navigate(event: KeyboardEvent) {
    const index = selected < 0 && range ? Math.floor((range.fromMs - start) / step) : selected
    if (event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault()
      const base = Math.max(0, index)
      const left = range ? Math.floor((range.fromMs - start) / step) : base
      const right = range ? Math.ceil((range.toMs - start) / step) - 1 : base
      onRange(event.key === "ArrowLeft"
        ? interval(Math.max(0, left - 1), right)
        : interval(left, Math.min(bars.length - 1, right + 1)))
      return
    }
    switch (event.key) {
      case "Home": seek(bars.findIndex((_, i) => inside(i))); break
      case "End": seek(range ? Math.ceil((range.toMs - start) / step) - 1 : bars.length - 1, -1); break
      case "ArrowRight":
      case "ArrowUp": seek(index + 1); break
      case "ArrowLeft":
      case "ArrowDown": seek(Math.max(0, index - 1), -1); break
      default: return
    }
    event.preventDefault()
    setHover(undefined)
  }

  const ticks = Math.min(5, bars.length + 1)
  return (
    <div className="text-caption tabular-nums text-label-secondary">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="text-footnote font-semibold text-label">{label}热度</h3>
        <span>每 {step / MINUTE} 分钟</span>
        <span>点击定位 · 拖动筛选</span>
        <span className="ml-auto">
          {brush
            ? `${formatTime(brush.fromMs, false)}–${formatTime(brush.toMs, false)} · ${bars.reduce((sum, bar, i) => inside(i) ? sum + bar.count : sum, 0)} 条`
            : bars[current] ? describe(current) : `峰值 ${peak.toLocaleString("zh-CN")} 条`}
        </span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`按${label}热度定位记录`}
        aria-valuemin={0}
        aria-valuemax={bars.length - 1}
        aria-valuenow={Math.max(0, selected)}
        aria-valuetext={!bars[selected] ? "从头查看" : describe(selected)}
        className="grid h-20 select-none cursor-crosshair touch-pan-y auto-cols-fr grid-flow-col items-end border-b border-separator focus-visible:outline-tint"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { index: indexAt(event), x: event.clientX }
        }}
        onPointerMove={(event) => {
          const index = indexAt(event)
          setHover(index)
          if (drag.current && Math.abs(event.clientX - drag.current.x) >= 4) {
            setDragStart(drag.current.index)
          }
        }}
        onPointerUp={(event) => {
          const origin = drag.current
          if (!origin || !event.isPrimary) return
          const index = indexAt(event)
          if (Math.abs(event.clientX - origin.x) >= 4) onRange(interval(origin.index, index))
          else seek(index)
          drag.current = null
          setDragStart(undefined)
          setHover(undefined)
        }}
        onLostPointerCapture={() => {
          drag.current = null
          setDragStart(undefined)
          setHover(undefined)
        }}
        onPointerLeave={() => setHover(undefined)}
        onKeyDown={navigate}
      >
        {bars.map((bar, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={`relative flex h-full min-w-0 items-end justify-center ${visibleRange ? inside(index) ? "bg-tint/15" : "opacity-30" : ""}`}
          >
            {current === index && <span className="absolute inset-y-0 left-1/2 border-l border-dashed border-label-secondary" />}
            <span
              className={`w-4/5 rounded-t-sm ${index === selected ? "bg-chart-4" : index === hover ? "bg-label" : "bg-chart-2/75"}`}
              style={{ height: bar.count ? `max(2px, ${bar.count / peak * 100}%)` : 0 }}
            />
          </span>
        ))}
      </div>
      {session.songs && session.songs.length > 0 && (
        <div className="relative mt-1 h-3 rounded bg-fill" aria-label="演唱区间">
          {session.songs.map((song, i) => {
            const left = Math.max(0, (song.start_ms - start) / (step * bars.length))
            const width = Math.min(1 - left, (song.end_ms - song.start_ms) / (step * bars.length))
            const name = song.title_guess || "演唱片段"
            return <button key={i} type="button" onClick={() => onSeek(song.start_ms)}
              className="absolute inset-y-0 cursor-pointer rounded-sm bg-tint/60 hover:bg-tint focus-visible:outline-tint"
              style={{ left: String(left * 100) + "%", width: String(width * 100) + "%", minWidth: 2 }}
              title={[name, formatTime(song.start_ms, true), formatTime(song.end_ms, true)].join(" · ")}
              aria-label={name + " " + formatTime(song.start_ms, true)} />
          })}
        </div>
      )}
      <div className="mt-1 flex justify-between" aria-hidden="true">
        {Array.from({ length: ticks }, (_, i) => <span key={i}>{format(Math.round(i * bars.length / (ticks - 1)))}</span>)}
      </div>
    </div>
  )
}
