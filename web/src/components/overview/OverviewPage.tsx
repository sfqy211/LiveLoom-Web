import { ChromeButton, PageContainer, StateView, TopBar } from "@/components/glass"
import { useOverview, type OverviewRange } from "@/lib/api"
import { RotateCcw } from "lucide-react"
import type { ReactNode } from "react"
import { HeatCard } from "./HeatCard"
import { StatCards } from "./StatCards"
import { StreamerSearch } from "./StreamerSearch"
import { describeOverviewError } from "./presenters"

export interface OverviewPageProps {
  /** 选中搜索候选里的某位主播：跳去他的详情页。 */
  onOpenStreamer: (uid: string) => void
  /** 曲线跨度，从 URL 来。 */
  range: OverviewRange
  onRangeChange: (range: OverviewRange) => void
  /** 站内导航。 */
  nav: ReactNode
}

/**
 * 首页只有两块：顶部的边打边搜，和 24 小时曲线。
 *
 * 不放汇总数字、也不写任何解读性文字：数值在悬停时给出。
 * 场次同样不在这里——每场直播都属于某位主播，从搜索进到详情里看。
 */
export function OverviewPage({ onOpenStreamer, range, onRangeChange, nav }: OverviewPageProps) {
  const overview = useOverview(range)
  const errorCopy = overview.error ? describeOverviewError(overview.error) : null

  return (
    <>
      <TopBar nav={nav} status />
      {/*
        首页是一个「一屏看全」的仪表盘：顶栏、搜索、四格统计、曲线四块，
        在视口高度里均匀分布，而不是全堆在顶部、下面留一大片空白。
        `min-h-[calc(100svh-3.5rem)]` 减去顶栏高度，`justify-between` 把它们摊开；
        屏幕矮的时候仍然按内容自然滚动，不会被压扁。
      */}
      <PageContainer className="flex min-h-[calc(100svh-3.5rem)] flex-col pb-6">
        <h1 className="sr-only">按主播找回每一场直播</h1>
        <div className="mx-auto w-full max-w-2xl">
          <StreamerSearch onOpenStreamer={onOpenStreamer} />
        </div>

        <div className="mt-4 flex flex-1 flex-col gap-3">
          {overview.isError && errorCopy ? (
            <StateView
              state="error"
              title={errorCopy.title}
              description={errorCopy.description}
              action={
                <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void overview.refetch()}>
                  重试
                </ChromeButton>
              }
            />
          ) : (
            <>
              <StatCards overview={overview.data} />
              <HeatCard
                overview={overview.data}
                isPending={overview.isPending}
                error={overview.error}
                range={range}
                onRangeChange={onRangeChange}
                onRetry={() => void overview.refetch()}
                className="flex-1"
              />
            </>
          )}
        </div>
      </PageContainer>
    </>
  )
}
