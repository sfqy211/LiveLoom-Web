import { formatArchiveTime } from "@danmaku-kit/ui/display"
import type { OverviewBucket } from "@/lib/api"
import { formatCount } from "@/lib/format"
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

/**
 * 首页的 24 小时曲线。这个文件只通过 React.lazy 引入：Recharts 体积大，不能进主包。
 *
 * 四条线：进场、弹幕、礼物、在线人数。前三条共用左侧「条数」轴，
 * 在线人数单独走右侧「人」轴——量级差两三个数量级，放同一根轴上会被压成一条直线。
 */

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

function ChartTooltip({ active, payload }: Partial<TooltipContentProps<number>>): ReactElement | null {
  const entry = payload?.[0]
  const point: unknown = entry?.payload
  if (!active || !isChartPoint(point)) return null

  const rows = [
    { label: "进场", value: point.entries, className: "bg-chart-1" },
    { label: "弹幕", value: point.chats, className: "bg-chart-2" },
    { label: "礼物", value: point.gifts, className: "bg-chart-4" },
  ]

  return (
    <div className="material material-raised rounded-lg px-3 py-2 text-footnote">
      <p className="tabular-nums text-label-secondary">
        {formatArchiveTime(point.at_ms, false)}–{formatArchiveTime(point.at_ms + 3_600_000, false)}
      </p>
      {rows.map((row) => (
        <p key={row.label} className="tabular-nums text-label">
          <span aria-hidden="true" className={`mr-3 inline-block h-0.5 w-4 align-middle ${row.className}`} />
          {row.label} {formatCount(row.value)} 条
        </p>
      ))}
      <p className="tabular-nums text-label">
        <span aria-hidden="true" className="mr-3 inline-block w-4 border-t-2 border-dashed border-chart-3 align-middle" />
        在线 {point.online_avg === null ? "无采样" : formatCount(point.online_avg)}
      </p>
    </div>
  )
}

export interface OverviewChartProps {
  buckets: OverviewBucket[]
}

/**
 * 颜色全部走 --chart-* token，明暗两个模式自动成对切换。
 * 不开动画：一张静态的曲线图没有状态要说明。
 */
export default function OverviewChart({ buckets }: OverviewChartProps): ReactElement {
  // useId 的结果带特殊字符，不能直接放进 url(#…)；只保留字母数字。
  const gradientId = `overview-line-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  // 在线人数缺采样的小时不能画成 0：那会在曲线上留下一段假的贴地直线。
  // Recharts 的 connectNulls={false} 会让缺口断开，这里保持默认。
  const data = buckets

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
      {/* 左轴：进场 / 弹幕 / 礼物三条曲线的条数 */}
      <YAxis
        yAxisId="counts"
        domain={[0, "auto"]}
        tickFormatter={(value: number) => formatCount(value)}
        tick={{ className: "text-caption", fill: "currentColor" }}
        axisLine={false}
        tickLine={false}
        width={56}
      />
      {/* 右轴：在线人数 */}
      <YAxis
        yAxisId="online"
        orientation="right"
        domain={[0, "auto"]}
        tickFormatter={(value: number) => formatCount(value)}
        tick={{ className: "text-caption", fill: "currentColor" }}
        axisLine={false}
        tickLine={false}
        width={52}
      />
      <Tooltip
        content={<ChartTooltip />}
        isAnimationActive={false}
        cursor={{ className: "stroke-separator", strokeDasharray: "4 4" }}
      />
      <Line
        yAxisId="counts"
        dataKey="entries"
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
        yAxisId="counts"
        fill={`url(#${gradientId})`}
        fillOpacity={1}
        dataKey="chats"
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
        yAxisId="counts"
        dataKey="gifts"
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
        yAxisId="online"
        dataKey="online_avg"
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
