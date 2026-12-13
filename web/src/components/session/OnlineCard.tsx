import { MaterialCard } from "@/components/glass"
import { Skeleton } from "@/components/ui/skeleton"
import type { ApiError, OnlineSample } from "@/lib/api"
import { lazy, Suspense, useId, useMemo, type ReactElement, type ReactNode } from "react"
import { ChartBoundary } from "./ChartBoundary"
import { InlineError } from "./InlineError"
import { describeOnline, summarizeOnline } from "./online-summary"

// Recharts 体积大，只在真的要画图时才去下载它。
const OnlineChart = lazy(() => import("./OnlineChart"))

const EMPTY: OnlineSample[] = []

/** 图表区域的高度是固定的：加载占位、真正的图、失败提示都占同样高，图加载完时页面不会跳。 */
const CHART_FRAME = "h-52 w-full sm:h-56"

export interface OnlineCardProps {
  samples: OnlineSample[] | undefined
  isPending: boolean
  error: ApiError | null
  onRetry: () => void
}

function ChartSkeleton() {
  return (
    <div role="status" aria-label="正在加载在线人数" className={CHART_FRAME}>
      <span className="sr-only">正在加载在线人数</span>
      <Skeleton className="h-full w-full rounded-2xl" />
    </div>
  )
}

function Legend() {
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-1">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="inline-block h-0.5 w-5 bg-chart-1" />
        在线人数
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="inline-block w-5 border-t-2 border-dashed border-chart-3" />
        高能用户
      </li>
    </ul>
  )
}

/**
 * 在线人数卡片。采样点不足两个时画不了曲线，只给文字；没有采样时不摆一张空图，
 * 改成一句说明。图下面始终有一段文字等价信息（峰值及出现时间、采样点数）。
 */
export function OnlineCard({ samples, isPending, error, onRetry }: OnlineCardProps): ReactElement {
  const headingId = useId()
  const summary = useMemo(() => summarizeOnline(samples ?? EMPTY), [samples])

  let body: ReactNode
  if (isPending) {
    body = <ChartSkeleton />
  } else if (error) {
    body = <InlineError message={`在线人数没能加载（${error.message}）。`} onRetry={onRetry} />
  } else if (!summary) {
    body = <p className="text-subhead text-label-secondary">这场直播没有记录在线人数。</p>
  } else if (summary.count === 1) {
    body = <p className="text-subhead text-label-secondary">{describeOnline(summary)}</p>
  } else {
    body = (
      <figure>
        <div className={CHART_FRAME}>
          {/* 图表的代码块下载失败、或者渲染出错，都只影响这一块：下面的文字摘要有同样的信息 */}
          <ChartBoundary fallback={<p className="text-subhead text-label-secondary">图表没能加载出来，下面的文字摘要有同样的信息。</p>}>
            <Suspense fallback={<Skeleton className="h-full w-full rounded-2xl" />}>
              <OnlineChart samples={samples ?? EMPTY} />
            </Suspense>
          </ChartBoundary>
        </div>
        <figcaption className="mt-4 flex flex-col gap-2 text-footnote text-label-secondary">
          <Legend />
          <p>{describeOnline(summary)}</p>
        </figcaption>
      </figure>
    )
  }

  return (
    <MaterialCard aria-labelledby={headingId}>
      <h2 id={headingId} className="eyebrow mb-4">
        在线人数
      </h2>
      {body}
    </MaterialCard>
  )
}
