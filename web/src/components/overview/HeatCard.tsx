import { MaterialCard } from "@/components/glass"
import { Skeleton } from "@/components/ui/skeleton"
import type { ApiError, Overview } from "@/lib/api"
import { lazy, Suspense, useId, type ReactElement, type ReactNode } from "react"
import { ChartBoundary } from "@/components/session/ChartBoundary"
import { InlineError } from "@/components/session/InlineError"

// Recharts 体积大，只在真的要画图时才去下载它。
const OverviewChart = lazy(() => import("./OverviewChart"))

/** 图表区域的高度是固定的：加载占位、真正的图、失败提示都占同样高，图加载完时页面不会跳。 */
const CHART_FRAME = "h-60 w-full sm:h-64"

export interface HeatCardProps {
  overview: Overview | undefined
  isPending: boolean
  error: ApiError | null
  onRetry: () => void
}

function ChartSkeleton() {
  return (
    <div role="status" aria-label="正在加载" className={CHART_FRAME}>
      <span className="sr-only">正在加载</span>
      <Skeleton className="h-full w-full rounded-2xl" />
    </div>
  )
}

/** 图例：四条曲线的名字与颜色。只陈述画了什么，不做任何解读。 */
function Legend() {
  const items = [
    { label: "进场", className: "bg-chart-1" },
    { label: "弹幕", className: "bg-chart-2" },
    { label: "礼物", className: "bg-chart-4" },
  ]
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1 text-footnote text-label-secondary">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          <span aria-hidden="true" className={`inline-block h-0.5 w-5 ${item.className}`} />
          {item.label}
        </li>
      ))}
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed border-chart-3" />
        在线人数
      </li>
    </ul>
  )
}

/**
 * 24 小时曲线。窗口里没有数据时只写一句「暂无数据」，不做任何说明性描述。
 *
 * 线本身的数值靠悬停给出；图下面只放图例，不写总量、峰值、环比这类文字。
 */
export function HeatCard({ overview, isPending, error, onRetry }: HeatCardProps): ReactElement {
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
    body = (
      <figure className="flex flex-col gap-3">
        <div className={CHART_FRAME}>
          {/* 图表的代码块下载失败、或者渲染出错，都只影响这一块 */}
          <ChartBoundary fallback={<p className="text-subhead text-label-secondary">曲线没能加载。</p>}>
            <Suspense fallback={<Skeleton className="h-full w-full rounded-2xl" />}>
              <OverviewChart buckets={buckets} />
            </Suspense>
          </ChartBoundary>
        </div>
        <figcaption>
          <Legend />
        </figcaption>
      </figure>
    )
  }

  return (
    <MaterialCard aria-labelledby={headingId}>
      <h2 id={headingId} className="text-title-3 text-label">
        24 小时采集热度
      </h2>
      <div className="mt-2">{body}</div>
    </MaterialCard>
  )
}
