import { ChromeButton, PageContainer, StateView } from "@/components/glass"
import { useOverview, type OverviewRange } from "@/lib/api"
import { RotateCcw } from "lucide-react"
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
}

/** 主播搜索与全站统计。选择主播后前往详情页查看场次。 */
export function OverviewPage({ onOpenStreamer, range, onRangeChange }: OverviewPageProps) {
  const overview = useOverview(range)
  const errorCopy = overview.error ? describeOverviewError(overview.error) : null

  return (
    <PageContainer className="pb-3 pt-6 sm:pt-8 lg:px-8 lg:pt-[clamp(2rem,5svh,4rem)]">
      <h1 className="sr-only">按主播找回每一场直播</h1>
      <div className="mx-auto w-full max-w-2xl">
        <StreamerSearch onOpenStreamer={onOpenStreamer} />
      </div>

      <div className="mt-6 flex flex-col gap-4 sm:mt-8 lg:gap-5">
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
            />
          </>
        )}
      </div>
    </PageContainer>
  )
}
