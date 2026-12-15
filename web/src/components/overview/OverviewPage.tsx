import { ChromeButton, PageContainer, StateView, TopBar } from "@/components/glass"
import { useOverview } from "@/lib/api"
import { RotateCcw } from "lucide-react"
import type { ReactNode } from "react"
import { HeatCard } from "./HeatCard"
import { StreamerSearch } from "./StreamerSearch"
import { describeOverviewError } from "./presenters"

export interface OverviewPageProps {
  /** 选中搜索候选里的某位主播：跳去他的详情页。 */
  onOpenStreamer: (uid: string) => void
  /** 站内导航。 */
  nav: ReactNode
}

/**
 * 首页只有两块：顶部的边打边搜，和 24 小时曲线。
 *
 * 不放汇总数字、也不写任何解读性文字：数值在悬停时给出。
 * 场次同样不在这里——每场直播都属于某位主播，从搜索进到详情里看。
 */
export function OverviewPage({ onOpenStreamer, nav }: OverviewPageProps) {
  const overview = useOverview()
  const errorCopy = overview.error ? describeOverviewError(overview.error) : null

  return (
    <>
      <TopBar nav={nav} />
      <PageContainer>
        <h1 className="sr-only">按主播找回每一场直播</h1>
        <div className="mx-auto w-full max-w-2xl pt-4 sm:pt-8">
          <StreamerSearch onOpenStreamer={onOpenStreamer} />
        </div>

        <div className="mt-10 sm:mt-12">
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
          ) : overview.isPending ? (
            <StateView state="loading" rows={2} />
          ) : (
            <HeatCard
              overview={overview.data}
              isPending={overview.isPending}
              error={overview.error}
              onRetry={() => void overview.refetch()}
            />
          )}
        </div>
      </PageContainer>
    </>
  )
}
