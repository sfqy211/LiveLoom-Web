import { useMemo, useState, type KeyboardEvent, type MouseEvent } from "react"
import { formatTime } from "@/lib/format"
import type { SessionDetail } from "@/lib/api"
import type { CategoryFilter } from "./session-format"

const MINUTE = 60_000
const MAX_BARS = 144

interface Props {
  session: SessionDetail
  category: CategoryFilter
  fromMs?: number
  onSeek: (time?: number) => void
}

interface Bar {
  count: number
  firstMs?: number
}

function buildTrack(session: SessionDetail, category: CategoryFilter) {
  const heat = session.heat ?? []
  const first = Math.min(session.live_start_ms, heat[0]?.first_ms ?? session.live_start_ms)
  const start = Math.floor(first / MINUTE) * MINUTE
  const end = Math.max(session.live_end_ms ?? session.observed_until_ms, heat.at(-1)?.first_ms ?? start)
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

export function SessionHeat({ session, category, fromMs, onSeek }: Props) {
  const metric = category === "all" && session.event_counts.chat > 0 ? "chat" : category
  const { bars, start, step, peak } = useMemo(() => buildTrack(session, metric), [session, metric])
  const [hover, setHover] = useState<number>()
  if (!peak) return null

  const label = { all: "事件", chat: "弹幕", gift: "礼物", activity: "动态" }[metric]
  const selected = bars.findIndex((bar) => bar.firstMs === fromMs && fromMs !== undefined)
  const current = hover ?? selected
  const format = (index: number) => formatTime(start + index * step, false)
  const describe = (index: number) => `${format(index)}–${format(index + 1)} · ${bars[index].count.toLocaleString("zh-CN")} 条`
  const indexAt = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const index = Math.floor((event.clientX - rect.left) / rect.width * bars.length)
    return Math.min(bars.length - 1, Math.max(0, index))
  }

  function seek(index: number, direction = 1) {
    // 空白时段优先向后找记录，尾部空白回落到最后一条有记录的柱。
    let target = index
    while (bars[target] && !bars[target].count) target += direction
    if (!bars[target]) {
      target = index
      while (bars[target] && !bars[target].count) target -= direction
    }
    if (bars[target]) onSeek(bars[target].firstMs)
  }

  function navigate(event: KeyboardEvent) {
    const index = selected
    switch (event.key) {
      case "Home": seek(0); break
      case "End": seek(bars.length - 1, -1); break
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
        <span className="ml-auto">{bars[current] ? describe(current) : `峰值 ${peak.toLocaleString("zh-CN")} 条`}</span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`按${label}热度定位记录`}
        aria-valuemin={0}
        aria-valuemax={bars.length - 1}
        aria-valuenow={Math.max(0, selected)}
        aria-valuetext={selected < 0 ? "从头查看" : describe(selected)}
        className="grid h-20 cursor-crosshair touch-pan-y auto-cols-fr grid-flow-col items-end border-b border-separator focus-visible:outline-tint"
        onPointerMove={(event) => setHover(indexAt(event))}
        onPointerLeave={() => setHover(undefined)}
        onClick={(event) => {
          seek(indexAt(event))
          setHover(undefined)
        }}
        onKeyDown={navigate}
      >
        {bars.map((bar, index) => (
          <span
            key={index}
            aria-hidden="true"
            className="relative flex h-full min-w-0 items-end justify-center"
          >
            {current === index && <span className="absolute inset-y-0 left-1/2 border-l border-dashed border-label-secondary" />}
            <span
              className={`w-4/5 rounded-t-sm ${index === selected ? "bg-chart-4" : index === hover ? "bg-label" : "bg-chart-2/75"}`}
              style={{ height: bar.count ? `max(2px, ${bar.count / peak * 100}%)` : 0 }}
            />
          </span>
        ))}
      </div>
      <div className="mt-1 flex justify-between" aria-hidden="true">
        {Array.from({ length: ticks }, (_, i) => <span key={i}>{format(Math.round(i * bars.length / (ticks - 1)))}</span>)}
      </div>
    </div>
  )
}
