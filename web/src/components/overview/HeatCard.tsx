import { MaterialCard, SegmentedControl } from "@/components/glass"
import { Skeleton } from "@/components/ui/skeleton"
import { OVERVIEW_RANGES, type ApiError, type Overview, type OverviewBucket, type OverviewRange } from "@/lib/api"
import { lazy, Suspense, useId, type ReactElement, type ReactNode } from "react"
import { ChartBoundary } from "@/components/session/ChartBoundary"
import { InlineError } from "@/components/session/InlineError"

// Recharts 体积大，只在真的要画图时才去下载它。
const OverviewChart = lazy(() => import("./OverviewChart"))

// 给 Recharts 和加载占位相同的明确高度，限制高屏上的曲线高度，窄屏为两排统计留出空间。
const CHART_FRAME =
  "h-[clamp(12rem,calc(75svh-23rem),22rem)] w-full lg:h-[clamp(14rem,calc(75svh-19rem),26rem)]"

export interface HeatCardProps {
  overview: Overview | undefined
  isPending: boolean
  error: ApiError | null
  /** 当前跨度。 */
  range: OverviewRange
  onRangeChange: (range: OverviewRange) => void
  onRetry: () => void
}

const RANGE_LABELS: Record<OverviewRange, string> = {
  "24h": "24小时",
  "7d": "近7天",
  "30d": "近30天",
}

const rangeOptions = OVERVIEW_RANGES.map((value) => ({ value, label: RANGE_LABELS[value] }))

function ChartSkeleton() {
  return (
    <div role="status" aria-label="正在加载" className={CHART_FRAME}>
      <span className="sr-only">正在加载</span>
      <Skeleton className="h-full w-full rounded-lg" />
    </div>
  )
}

function getPeaks(buckets: OverviewBucket[]) {
  const online = buckets.flatMap((bucket) => bucket.online_avg === null ? [] : [bucket.online_avg])
  return {
    entries: Math.max(...buckets.map((bucket) => bucket.entries)),
    chats: Math.max(...buckets.map((bucket) => bucket.chats)),
    gifts: Math.max(...buckets.map((bucket) => bucket.gifts)),
    online_avg: online.length ? Math.max(...online) : null,
  }
}

export type HeatPeaks = ReturnType<typeof getPeaks>

function Legend({ peaks }: { peaks: HeatPeaks }) {
  const items = [
    { label: "进场", className: "bg-chart-1", value: peaks.entries },
    { label: "弹幕", className: "bg-chart-2", value: peaks.chats },
    { label: "礼物", className: "bg-chart-4", value: peaks.gifts },
    { label: "在线人数", className: "border-t-2 border-dashed border-chart-3", value: peaks.online_avg },
  ]
  return (
    <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-footnote text-label-secondary sm:flex sm:flex-wrap sm:gap-x-5">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span aria-hidden="true" className={`inline-block h-0.5 w-5 shrink-0 ${item.className}`} />
          <span>{item.label}</span>
          <span className="tabular-nums text-label">{item.value?.toLocaleString("zh-CN") ?? "无采样"}</span>
        </li>
      ))}
    </ul>
  )
}

export function HeatCard({
  overview,
  isPending,
  error,
  range,
  onRangeChange,
  onRetry,
}: HeatCardProps): ReactElement {
  const headingId = useId()
  const window = overview?.window
  const buckets = window?.buckets ?? []
  const hasData = buckets.length > 1 && window !== undefined && window.events > 0

  let body: ReactNode
  if (isPending) {
    body = <ChartSkeleton />
  } else if (error) {
    body = <InlineError message="曲线没能加载。" onRetry={onRetry} />
  } else if (!overview) {
    body = <ChartSkeleton />
  } else if (!hasData) {
    body = <p className="text-subhead text-label-secondary">暂无数据</p>
  } else {
    const peaks = getPeaks(buckets)
    body = (
      <figure className="flex flex-col gap-3">
        <div className={CHART_FRAME}>
          {/* 图表的代码块下载失败、或者渲染出错，都只影响这一块 */}
          <ChartBoundary fallback={<p className="text-subhead text-label-secondary">曲线没能加载。</p>}>
            <Suspense fallback={<Skeleton className="h-full w-full rounded-lg" />}>
              <OverviewChart buckets={buckets} peaks={peaks} bucketMs={window.bucket_ms} />
            </Suspense>
          </ChartBoundary>
        </div>
        <figcaption className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="text-caption text-label-secondary">各项峰值（100%）</span>
          <Legend peaks={peaks} />
        </figcaption>
      </figure>
    )
  }

  return (
    <MaterialCard aria-labelledby={headingId}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id={headingId} className="text-subhead font-semibold text-label">
          采集热度
        </h2>
        <SegmentedControl
          aria-label="选择曲线跨度"
          mode="buttons"
          size="sm"
          options={rangeOptions}
          value={range}
          onChange={onRangeChange}
        />
      </div>
      <div className="mt-3">{body}</div>
    </MaterialCard>
  )
}
