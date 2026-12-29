import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
import { useSessionOnline, type OnlineSample, type SessionDetail } from "@/lib/api"
import { formatCount, formatTime } from "@/lib/format"
import { describeOnline, summarizeOnline } from "./online-summary"
import type { CategoryFilter } from "./session-format"
import { songTitle } from "./song-copy"

const MINUTE = 60_000
const MAX_BARS = 144
const EMPTY: OnlineSample[] = []

export interface TimeRange {
  fromMs: number
  toMs: number
}

interface Props {
  session: SessionDetail
  category: CategoryFilter
  interval: number | false
  atMs?: number
  range?: TimeRange
  onSeek: (time: number) => void
  onRange: (range: TimeRange) => void
}

interface Bar {
  count: number
  firstMs?: number
  samples: OnlineSample[]
}

function buildTrack(session: SessionDetail, category: CategoryFilter, samples: OnlineSample[]) {
  const heat = session.heat ?? []
  const online = summarizeOnline(samples)
  const first = Math.min(session.live_start_ms, heat[0]?.first_ms ?? Infinity, online?.firstAtMs ?? Infinity)
  const start = Math.floor(first / MINUTE) * MINUTE
  const end = Math.max(session.live_end_ms ?? session.observed_until_ms, heat.at(-1)?.first_ms ?? start,
    online?.lastAtMs ?? start, ...(session.songs ?? []).map(s => s.end_ms))
  const minutes = Math.max(1, Math.floor((end - start) / MINUTE) + 1)
  const step = Math.ceil(minutes / MAX_BARS) * MINUTE
  const bars = Array.from({ length: Math.ceil(minutes * MINUTE / step) }, (): Bar => ({ count: 0, samples: [] }))
  for (const point of heat) {
    if (category !== "all" && point.category !== category) continue
    const bar = bars[Math.floor((point.first_ms - start) / step)]
    bar.firstMs ??= point.first_ms
    bar.count += point.count
  }
  for (const sample of samples) {
    bars[Math.floor((sample.at_ms - start) / step)].samples.push(sample)
  }
  const span = step * bars.length
  const maxUsers = Math.max(online?.peakOnline ?? 0, online?.peakHighEnergy ?? 0, 1)
  // 纵轴分别按人数和条数缩放，横轴共同使用真实时间。采样中断超过一个完整时间格时断线。
  function line(field: "online" | "high_energy") {
    return samples.map((sample, index) => {
      const move = !index || sample.at_ms - samples[index - 1].at_ms > step
      const x = ((sample.at_ms - start) / span * 1000).toFixed(2)
      const y = (97 - sample[field] / maxUsers * 92).toFixed(2)
      const isolated = move && (!samples[index + 1] || samples[index + 1].at_ms - sample.at_ms > step)
      return (move ? "M" : "L") + x + " " + y + (isolated ? "h0" : "")
    }).join(" ")
  }
  return {
    start, step, span, bars, online, peak: Math.max(...bars.map(bar => bar.count)),
    onlineLine: line("online"),
    highEnergyLine: online && !online.highEnergyAlwaysEqualsOnline ? line("high_energy") : "",
  }
}

export function SessionHeat({ session, category, atMs, range, onSeek, onRange, interval: poll }: Props) {
  const metric = category === "all" && session.event_counts.chat > 0 ? "chat" : category
  const query = useSessionOnline(session.session_id, { refetchInterval: poll })
  const { bars, start, step, span, peak, online, onlineLine, highEnergyLine } = useMemo(
    () => buildTrack(session, metric, query.data ?? EMPTY), [session, metric, query.data])
  const [hover, setHover] = useState<number>()
  const drag = useRef<{ index: number; x: number } | null>(null)
  const [dragStart, setDragStart] = useState<number>()
  const onlineText = online ? describeOnline(online) : "这场直播没有记录在线人数。"
  const status = query.error ? (
    <button type="button" className="cursor-pointer text-tint" onClick={() => void query.refetch()}>在线人数加载失败，重试</button>
  ) : query.isPending ? "正在加载在线人数" : onlineText
  if (!peak && !session.songs?.length && !online) {
    return <div className="text-footnote text-label-secondary">{status}</div>
  }

  const label = { all: "事件", chat: "弹幕", gift: "礼物", activity: "动态" }[metric]
  const selected = atMs === undefined ? -1 : Math.min(bars.length - 1, Math.max(0, Math.floor((atMs - start) / step)))
  const cursor = atMs === undefined ? undefined : Math.max(0, Math.min(100, (atMs - start) / span * 100))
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
  const format = (index: number) => formatTime(timeAt(index), false)
  function describe(index: number, time?: number) {
    const bar = bars[index]
    const at = time ?? timeAt(index) + step / 2
    const when = time === undefined ? format(index) + "–" + format(index + 1) : formatTime(time, true)
    const sample = bar.samples.reduce<OnlineSample | undefined>((nearest, point) =>
      !nearest || Math.abs(point.at_ms - at) < Math.abs(nearest.at_ms - at) ? point : nearest, undefined)
    const parts = [when, formatCount(bar.count) + " 条"]
    if (sample) {
      parts.push("在线 " + formatCount(sample.online))
      if (highEnergyLine) parts.push("高能 " + formatCount(sample.high_energy))
    }
    return parts.join(" · ")
  }
  const indexAt = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const index = Math.floor((event.clientX - rect.left) / rect.width * bars.length)
    return Math.min(bars.length - 1, Math.max(0, index))
  }

  function seek(index: number, direction = 1) {
    if (!bars[index] || !inside(index)) return
    if (!peak) {
      onSeek(bars[index]?.samples[0]?.at_ms ?? timeAt(index))
      return
    }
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
  const readout = bars[current] ? describe(current, hover === undefined ? atMs : undefined) : "峰值 " + formatCount(peak) + " 条"
  const selectionCount = brush ? bars.reduce((sum, bar, i) => inside(i) ? sum + bar.count : sum, 0) : 0
  return (
    <div className="session-track sticky z-20 -mx-1 border-b border-separator bg-background/90! px-2 py-2.5 text-caption tabular-nums text-label-secondary backdrop-blur-md">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-footnote font-semibold text-label">
          <span aria-hidden="true" className="h-3 w-1 rounded-full bg-primary-fill" />{label}热度
        </h3>
        {online && <span className="flex items-center gap-1.5 text-label-tertiary" title={onlineText}>
          <span aria-hidden="true" className="h-[1.5px] w-3.5 rounded-full bg-chart-1" />在线人数
        </span>}
        {highEnergyLine && <span className="flex items-center gap-1.5 text-label-tertiary">
          <span aria-hidden="true" className="w-3.5 border-t-[1.5px] border-dashed border-chart-3" />高能用户
        </span>}
        <span className="hidden text-label-tertiary lg:inline">每 {step / MINUTE} 分钟 · 点击定位 · 拖动筛选</span>
        <span className="w-full font-medium text-label sm:ml-auto sm:w-auto">
          {brush
            ? formatTime(brush.fromMs, false) + "–" + formatTime(brush.toMs, false) + " · " + formatCount(selectionCount) + " 条"
            : readout}
        </span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`按${label}热度定位记录`}
        aria-valuemin={0}
        aria-valuemax={bars.length - 1}
        aria-valuenow={Math.max(0, selected)}
        aria-valuetext={!bars[selected] ? "从头查看" : describe(selected, atMs)}
        className="relative grid h-14 sm:h-[4.5rem] select-none cursor-crosshair touch-pan-y auto-cols-fr grid-flow-col items-end border-b border-separator/80 focus-visible:outline-tint"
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
            className={`relative flex h-full min-w-0 items-end justify-center ${visibleRange ? inside(index) ? "bg-tint/10" : "opacity-25" : ""}`}
          >
            {hover === index && <span className="absolute inset-y-0 left-1/2 border-l border-tint/45" />}
            <span
              className={`w-[72%] rounded-t-[2px] transition-colors duration-100 ${index === selected ? "bg-tint" : index === hover ? "bg-tint/85" : "bg-tint/40"}`}
              style={{ height: bar.count ? `max(3px, ${bar.count / peak * 100}%)` : 0 }}
            />
          </span>
        ))}
        {online && online.count > 1 && (
          <svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 size-full overflow-visible" fill="none">
            {highEnergyLine && <path d={highEnergyLine} className="stroke-chart-3" vectorEffect="non-scaling-stroke"
              strokeWidth="1.5" strokeDasharray="4 3" strokeLinecap="round" />}
            <path d={onlineLine} className="stroke-chart-1" vectorEffect="non-scaling-stroke"
              strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        )}
        {cursor !== undefined && <span aria-hidden="true"
          style={{ left: String(cursor) + "%" }}
          className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-primary-fill">
          <span className="absolute -top-0.5 left-1/2 size-2 -translate-x-1/2 rounded-full bg-primary-fill ring-2 ring-background" />
        </span>}
      </div>
      {session.songs && session.songs.length > 0 && (
        <div className="relative mt-1.5 h-2 rounded-full bg-fill" aria-label="演唱区间">
          {session.songs.map((song, i) => {
            const left = Math.max(0, (song.start_ms - start) / span)
            const width = Math.min(1 - left, (song.end_ms - song.start_ms) / span)
            const name = songTitle(song)
            return <button key={i} type="button" onClick={() => onSeek(song.start_ms)}
              className="absolute inset-y-0 cursor-pointer rounded-full bg-tint/70 transition-colors hover:bg-tint focus-visible:outline-tint"
              style={{ left: String(left * 100) + "%", width: String(width * 100) + "%", minWidth: 3 }}
              title={[name, formatTime(song.start_ms, true), formatTime(song.end_ms, true)].join(" · ")}
              aria-label={name + " " + formatTime(song.start_ms, true)} />
          })}
        </div>
      )}
      <div className="mt-1 flex justify-between text-label-tertiary" aria-hidden="true">
        {Array.from({ length: ticks }, (_, i) => <span key={i}>{format(Math.round(i * bars.length / (ticks - 1)))}</span>)}
      </div>
      {online && online.count > 1 && !query.error
        ? <p className="sr-only">{onlineText}</p>
        : <div className="mt-0.5 text-label-tertiary">{status}</div>}
    </div>
  )
}
