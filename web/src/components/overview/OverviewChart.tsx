import { formatArchiveTime } from "@danmaku-kit/ui/display"
import type { OverviewBucket } from "@/lib/api"
import { formatDay } from "@/lib/format"
import type { HeatPeaks } from "./HeatCard"
import { useId, type ReactElement } from "react"
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts"

/** 横轴刻度数：24 个小时配 6 个刻度。 */
const TICK_COUNT = 6

interface ChartPoint {
  at_ms: number
  entries: number
  chats: number
  gifts: number
  online_avg: number | null
}

function isChartPoint(value: unknown): value is ChartPoint {
  return (
    typeof value === "object" &&
    value !== null &&
    "at_ms" in value &&
    "entries" in value &&
    "chats" in value &&
    "gifts" in value &&
    "online_avg" in value
  )
}

/** 跨度超过两天时只标日期（月日），否则标时分。 */
function formatAxisTick(ms: number, buckets: readonly OverviewBucket[]): string {
  const first = buckets[0]?.at_ms ?? ms
  const last = buckets[buckets.length - 1]?.at_ms ?? ms
  if (last - first > 2 * 86_400_000) {
    const date = new Date(ms)
    // 用北京时间读月日
    const shifted = new Date(date.getTime() + 8 * 3_600_000)
    return `${shifted.getUTCMonth() + 1}/${shifted.getUTCDate()}`
  }
  return formatArchiveTime(ms, false)
}

/** 刻度落在桶的起点上，等间隔取若干个，首尾一定包含。 */
function pickTicks(buckets: readonly OverviewBucket[]): number[] {
  if (buckets.length === 0) return []
  if (buckets.length === 1) return [buckets[0].at_ms]
  const step = (buckets.length - 1) / TICK_COUNT
  return Array.from({ length: TICK_COUNT + 1 }, (_, index) => {
    const bucket = buckets[Math.round(index * step)] ?? buckets[buckets.length - 1]
    return bucket.at_ms
  })
}

function ChartTooltip({
  active,
  payload,
  bucketMs,
}: Partial<TooltipContentProps<number>> & { bucketMs: number }): ReactElement | null {
  const entry = payload?.[0]
  const point: unknown = entry?.payload
  if (!active || !isChartPoint(point)) return null

  const end = point.at_ms + bucketMs
  const startDay = formatDay(point.at_ms).slice(5)
  const endDay = formatDay(end).slice(5)
  const rows = [
    { label: "进场", value: point.entries, className: "bg-chart-1" },
    { label: "弹幕", value: point.chats, className: "bg-chart-2" },
    { label: "礼物", value: point.gifts, className: "bg-chart-4" },
  ]

  return (
    <div className="material material-raised rounded-lg px-3 py-2 text-footnote">
      <p className="tabular-nums text-label-secondary">
        {startDay} {formatArchiveTime(point.at_ms, false)}–{endDay !== startDay && endDay + " "}
        {formatArchiveTime(end, false)}
      </p>
      {rows.map((row) => (
        <p key={row.label} className="tabular-nums text-label">
          <span aria-hidden="true" className={`mr-3 inline-block h-0.5 w-4 align-middle ${row.className}`} />
          {row.label} {row.value.toLocaleString("zh-CN")} 条
        </p>
      ))}
      <p className="tabular-nums text-label">
        <span aria-hidden="true" className="mr-3 inline-block w-4 border-t-2 border-dashed border-chart-3 align-middle" />
        在线 {point.online_avg === null ? "无采样" : point.online_avg.toLocaleString("zh-CN") + " 人"}
      </p>
    </div>
  )
}

export interface OverviewChartProps {
  buckets: OverviewBucket[]
  peaks: HeatPeaks
  bucketMs: number
}

function percent(value: number, peak: number): number {
  return peak > 0 ? (value / peak) * 100 : 0
}

/**
 * 颜色全部走 --chart-* token，明暗两个模式自动成对切换。
 * 不开动画：一张静态的曲线图没有状态要说明。
 */
export default function OverviewChart({ buckets, peaks, bucketMs }: OverviewChartProps): ReactElement {
  // useId 的结果带特殊字符，不能直接放进 url(#…)；只保留字母数字。
  const gradientId = `overview-line-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  // 曲线按各自的峰值缩放，悬停仍读取原值。缺采样时保留断点。
  const data = buckets.map((bucket) => ({
    ...bucket,
    entriesPct: percent(bucket.entries, peaks.entries),
    chatsPct: percent(bucket.chats, peaks.chats),
    giftsPct: percent(bucket.gifts, peaks.gifts),
    onlinePct: bucket.online_avg === null ? null : percent(bucket.online_avg, peaks.online_avg ?? 0),
  }))

  return (
    <ComposedChart
      responsive
      data={data}
      margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
      // 文字等价信息在图下面，图本身对读屏软件隐藏
      accessibilityLayer={false}
      className="size-full text-label-secondary"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1" className="text-chart-2">
          <stop offset="0%" stopColor="currentColor" stopOpacity={0.16} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
        </linearGradient>
      </defs>
      <CartesianGrid vertical={false} stroke="currentColor" className="text-separator" />
      <XAxis
        dataKey="at_ms"
        type="number"
        domain={["dataMin", "dataMax"]}
        ticks={pickTicks(buckets)}
        // 跨度大时只写日期，写时分反而会让刻度重复
        tickFormatter={(ms: number) => formatAxisTick(ms, buckets)}
        tick={{ className: "text-caption", fill: "currentColor" }}
        tickMargin={8}
        axisLine={false}
        tickLine={false}
      />
      <YAxis
        domain={[0, 100]}
        ticks={[0, 25, 50, 75, 100]}
        unit="%"
        tick={{ className: "text-caption", fill: "currentColor" }}
        axisLine={false}
        tickLine={false}
        width={48}
      />
      <Tooltip
        content={<ChartTooltip bucketMs={bucketMs} />}
        isAnimationActive={false}
        cursor={{ className: "stroke-separator", strokeDasharray: "4 4" }}
      />
      <Line
        dataKey="entriesPct"
        name="进场"
        type="monotone"
        className="text-chart-1"
        stroke="currentColor"
        strokeWidth={2}
        dot={false}
        activeDot={{ r: 4 }}
        isAnimationActive={false}
      />
      <Area
        fill={`url(#${gradientId})`}
        fillOpacity={1}
        dataKey="chatsPct"
        name="弹幕"
        type="monotone"
        className="text-chart-2"
        stroke="currentColor"
        strokeWidth={2}
        dot={false}
        activeDot={{ r: 4 }}
        isAnimationActive={false}
      />
      <Line
        dataKey="giftsPct"
        name="礼物"
        type="monotone"
        className="text-chart-4"
        stroke="currentColor"
        strokeWidth={2}
        dot={false}
        activeDot={{ r: 4 }}
        isAnimationActive={false}
      />
      <Line
        dataKey="onlinePct"
        name="在线人数"
        type="monotone"
        className="text-chart-3"
        stroke="currentColor"
        strokeWidth={2}
        strokeDasharray="6 4"
        // 缺采样的小时断开，不假装是 0
        connectNulls={false}
        dot={false}
        activeDot={{ r: 4 }}
        isAnimationActive={false}
      />
    </ComposedChart>
  )
}
