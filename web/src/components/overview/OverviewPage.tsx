import { ChromeButton, PageContainer, StateView } from "@/components/glass"
import { useOverview, useSessionPage, useStreamerList, type OverviewRange } from "@/lib/api"
import { useFavorites } from "@/lib/favorites"
import { clearRecentStreamers, useRecentStreamers } from "@/lib/recent-visits"
import { RotateCcw } from "lucide-react"
import { ActiveStreamersList } from "./ActiveStreamersList"
import { HeroSpotlight } from "./HeroSpotlight"
import { LiveNowGrid } from "./LiveNowGrid"
import { RecentSessionsList } from "./RecentSessionsList"
import { buildHeroItems, describeOverviewError } from "./presenters"

export interface OverviewPageProps {
  /** 曲线跨度，从 URL 来。 */
  range: OverviewRange
  onRangeChange: (range: OverviewRange) => void
}

/**
 * 方案 B · 通栏柔焦沉浸式首页：
 * 1. Full-bleed blurred hero spotlight + 主播归属与直达 + 单行轻遥测；
 * 2. 「此刻正在直播」（无人开播时降级为「近期精选场次」）4 列 16:9 封面卡；
 * 3. 高密度非对称双栏内容流：「最新收录场次」 + 「今日活跃主播」。
 */
export function OverviewPage({ range }: OverviewPageProps) {
  const overview = useOverview(range)
  const streamerList = useStreamerList({})
  const sessionPage = useSessionPage({ limit: 12 })
  const recentUids = useRecentStreamers()
  const favoriteUids = useFavorites()

  const streamers = streamerList.data ?? []
  const sessions = sessionPage.data?.sessions ?? []
  const totalSessions = sessionPage.data?.total ?? overview.data?.totals.sessions ?? sessions.length
  const errorCopy = overview.error ? describeOverviewError(overview.error) : null

  const isEmpty =
    Boolean(overview.data) &&
    overview.data?.totals.sessions === 0 &&
    !streamerList.isPending &&
    !sessionPage.isPending &&
    streamers.length === 0 &&
    sessions.length === 0

  if (overview.isError && !overview.data && errorCopy) {
    return (
      <PageContainer className="pb-12 pt-6 sm:pt-8 lg:px-8">
        <h1 className="sr-only">按主播找回每一场直播</h1>
        <StateView
          state="error"
          title={errorCopy.title}
          description={errorCopy.description}
          action={
            <ChromeButton
              variant="filled"
              icon={<RotateCcw />}
              onClick={() => {
                void overview.refetch()
                void streamerList.refetch()
                void sessionPage.refetch()
              }}
            >
              重试
            </ChromeButton>
          }
        />
      </PageContainer>
    )
  }

  const heroItems = buildHeroItems(streamers, sessions, { recentUids, favoriteUids })
  const heroPending = overview.isPending && streamerList.isPending && sessionPage.isPending

  return (
    <div className="flex flex-col">
      <HeroSpotlight
        items={heroItems}
        overview={overview.data}
        isPending={heroPending}
        hasRecent={recentUids.length > 0}
        onClearRecent={clearRecentStreamers}
      />

      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-10 px-4 pb-16 pt-4 sm:px-6 sm:pt-6">
        {isEmpty ? (
          <StateView state="empty" title="暂无数据" description="还没有收录任何直播场次。" />
        ) : (
          <>
            <LiveNowGrid
              streamers={streamers}
              sessions={sessions}
              isPending={streamerList.isPending && sessionPage.isPending}
            />

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(19rem,1fr)] lg:gap-10">
              <RecentSessionsList
                sessions={sessions}
                total={totalSessions}
                streamers={streamers}
                isPending={sessionPage.isPending}
              />
              <ActiveStreamersList streamers={streamers} isPending={streamerList.isPending} />
            </div>
          </>
        )}
      </div>
    </div>
  )
}
