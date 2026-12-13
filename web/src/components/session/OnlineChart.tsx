import { formatArchiveTime } from "@danmaku-kit/ui/display"
import type { OnlineSample } from "@/lib/api"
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
 * 在线人数面积图。这个文件只通过 React.lazy 引入：Recharts 体积大，不能进主包。
 * 调用方（OnlineCard）保证至少有两个采样点，并且另有一段文字等价信息。
 */

/** 横轴刻度数：多了挤，少了看不出时间跨度。 */
const TICK_COUNT = 4

interface ChartPoint {
  at_ms: number
  online: number
  high_energy: number
}

function isChartPoint(value: unknown): value is ChartPoint {
  return (
    typeof value === "object" &&
    value !== null &&
    "at_ms" in value &&
    "online" in value &&
    "high_energy" in value
  )
}

/** 横轴是真实时间：采样不均匀时，点的间距也要跟着不均匀。刻度在首尾之间等距取。 */
function pickTicks(samples: readonly OnlineSample[]): number[] {
  const first = samples[0]?.at_ms ?? 0
  const last = samples[samples.length - 1]?.at_ms ?? 0
  if (first >= last) return [first]
  return Array.from(
    { length: TICK_COUNT + 1 },
    (_, index) => Math.round(first + ((last - first) * index) / TICK_COUNT),
  )
}

/**
 * 横轴刻度。采样跨度在一小时以内时只写时分会在小范围里重复（「20:37」出现四次），
 * 这时带上秒；跨度更大时秒没有区分价值，反而把轴挤满。
 */
function makeClockFormatter(firstMs: number, lastMs: number): (ms: number) => string {
  const withSeconds = lastMs - firstMs < 60 * 60 * 1000
  return (ms) => formatArchiveTime(ms, withSeconds)
}

// 写成 Partial：Recharts 会克隆这个元素并把 payload、active 等塞进来，使用处并不传任何属性。
function ChartTooltip({ active, payload }: Partial<TooltipContentProps<number>>): ReactElement | null {
  const entry = payload?.[0]
  const point: unknown = entry?.payload
  if (!active || !isChartPoint(point)) return null

  return (
    <div className="material material-raised rounded-2xl px-3 py-2 text-footnote">
      <p className="tabular-nums text-label-secondary">{formatArchiveTime(point.at_ms)}</p>
      <p className="tabular-nums text-label">
        <span className="mr-3 inline-block h-0.5 w-4 bg-chart-1 align-middle" aria-hidden="true" />
        在线 {formatCount(point.online)}
      </p>
      <p className="tabular-nums text-label">
        <span
          aria-hidden="true"
          className="mr-3 inline-block w-4 border-t-2 border-dashed border-chart-3 align-middle"
        />
        高能用户 {formatCount(point.high_energy)}
      </p>
    </div>
  )
}

export interface OnlineChartProps {
  samples: OnlineSample[]
}

/**
 * 纵轴是在线人数，横轴是北京时间。在线人数画成面积，高能用户数画成虚线：
 * 两者取自同一份榜单、数值经常完全相同，这时虚线正好落在面积的上沿，一眼能看出来是相等的。
 *
 * 颜色全部走 --chart-* / 文字 token（通过类名），明暗两个模式自动成对切换。
 * 不开动画：动效只用来说明状态变化，一张静态的曲线图没有状态要说明。
 */
export default function OnlineChart({ samples }: OnlineChartProps): ReactElement {
  // useId 的结果带特殊字符，不能直接放进 url(#…)；只保留字母数字。
  const gradientId = `online-area-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`
  const formatTick = makeClockFormatter(samples[0]?.at_ms ?? 0, samples[samples.length - 1]?.at_ms ?? 0)

  return (
    <ComposedChart
      responsive
      data={samples}
      margin={{ top: 8, right: 8, bottom: 0, left: 0 }}
      // 文字等价信息在图下面，图本身对读屏软件隐藏
      accessibilityLayer={false}
      className="h-52 w-full text-label-secondary sm:h-56"
    >
      <defs>
        {/* 渐变从当前颜色取色：颜色由下面 Area 的 text-chart-1 决定，明暗模式跟着 token 走 */}
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1" className="text-chart-1">
          <stop offset="0%" stopColor="currentColor" stopOpacity={0.3} />
          <stop offset="100%" stopColor="currentColor" stopOpacity={0.02} />
        </linearGradient>
      </defs>
      <CartesianGrid vertical={false} stroke="currentColor" className="text-separator" />
      <XAxis
        dataKey="at_ms"
        type="number"
        domain={["dataMin", "dataMax"]}
        ticks={pickTicks(samples)}
        tickFormatter={formatTick}
        tick={{ className: "text-caption", fill: "currentColor" }}
        tickMargin={8}
        axisLine={false}
        tickLine={false}
      />
      <YAxis
        domain={[0, "auto"]}
        tickFormatter={(value: number) => formatCount(value)}
        tick={{ className: "text-caption", fill: "currentColor" }}
        axisLine={false}
        tickLine={false}
        width={56}
      />
      <Tooltip
        content={<ChartTooltip />}
        isAnimationActive={false}
        cursor={{ className: "stroke-separator", strokeDasharray: "4 4" }}
      />
      <Area
        dataKey="online"
        type="monotone"
        stroke="currentColor"
        className="text-chart-1"
        strokeWidth={2}
        fill={`url(#${gradientId})`}
        isAnimationActive={false}
        activeDot={{ r: 4 }}
      />
      <Line
        dataKey="high_energy"
        type="monotone"
        stroke="currentColor"
        className="text-chart-3"
        strokeWidth={2}
        strokeDasharray="6 4"
        dot={false}
        activeDot={{ r: 4 }}
        isAnimationActive={false}
      />
    </ComposedChart>
  )
}
