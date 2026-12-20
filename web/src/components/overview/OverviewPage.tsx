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

/** 主播搜索与全站统计。选择主播后前往详情页查看场次。 */
export function OverviewPage({ onOpenStreamer, range, onRangeChange, nav }: OverviewPageProps) {
  const overview = useOverview(range)
  const errorCopy = overview.error ? describeOverviewError(overview.error) : null

  return (
    <>
      <TopBar nav={nav} status />
      <PageContainer className="flex min-h-[calc(100svh-3.5rem)] flex-col pb-6">
        <h1 className="sr-only">按主播找回每一场直播</h1>
        <div className="mx-auto w-full max-w-2xl">
          <StreamerSearch onOpenStreamer={onOpenStreamer} />
        </div>

        <div className="mt-4 flex flex-1 flex-col gap-3 lg:mt-6">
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
