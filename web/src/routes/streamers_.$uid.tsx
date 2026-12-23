import { SiteNav, StateView, ChromeLink, TopBar, PageContainer } from "@/components/glass"
import { StreamerDetailPage } from "@/components/streamers"
import { toCategoryFilter, toSearchCategory } from "@/components/session"
import { SITE_NAV } from "@/lib/nav"
import {
  parseStreamerUid,
  streamerDetailSearchSchema,
  type StreamerDetailSearch,
} from "@/lib/api"
import { createFileRoute } from "@tanstack/react-router"

function StreamerDetailRoute() {
  const { uid } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const parsed = parseStreamerUid(uid)

  // 路径里不是 UID（被人手改成别的）：不用去问服务端，直接按找不到处理
  if (!parsed) {
    return (
      <>
        <TopBar nav={<SiteNav items={SITE_NAV} />} />
        <PageContainer>
          <StateView
            state="empty"
            headingLevel={1}
            title="找不到这位主播"
            description="链接里的 UID 不像一个有效的 B 站 UID。"
            action={<ChromeLink href="/streamers">回到主播名录</ChromeLink>}
          />
        </PageContainer>
      </>
    )
  }

  // 兼容旧单日链接。自定义区间必须两端齐全，避免发出无界查询。
  const { day, from, to } = search
  const dates = day ? { from: day, to: day } : from && to && from <= to ? { from, to } : undefined

  return (
    <StreamerDetailPage
      key={parsed}
      uid={parsed}
      sessionId={search.session}
      category={toCategoryFilter(search.category)}
      onSessionChange={(session) => {
        void navigate({ search: (prev) => ({ ...prev, session }), resetScroll: false })
      }}
      onCategoryChange={(category) => {
        void navigate({
          search: (prev) => ({ ...prev, category: toSearchCategory(category) }),
          replace: true,
          resetScroll: false,
        })
      }}
      range={search.range ?? "30"}
      dates={dates}
      page={(search.page ?? 1) - 1}
      onRangeChange={(range) => {
        // 换时间段是明确的动作，回到第一页。
        void navigate({ resetScroll: false, search: (prev) => ({ ...prev, range, day: undefined, from: undefined, to: undefined, session: undefined, page: undefined }) })
      }}
      onDatesChange={(next) => {
        const single = next && next.from === next.to
        void navigate({
          resetScroll: false,
          search: (prev) => ({
            ...prev,
            day: single ? next.from : undefined,
            from: single ? undefined : next?.from,
            to: single ? undefined : next?.to,
            session: undefined,
            page: undefined,
          }),
        })
      }}
      onPageChange={(page) => {
        // 页码从 0 开始，URL 上写 1 起，读起来更自然
        void navigate({ resetScroll: false, search: (prev) => ({ ...prev, session: undefined, page: page + 1 }) })
      }}
      nav={<SiteNav items={SITE_NAV} />}
    />
  )
}

export const Route = createFileRoute("/streamers_/$uid")({
  validateSearch: (search): StreamerDetailSearch => streamerDetailSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "主播详情 · 万象台" }] }),
  component: StreamerDetailRoute,
})
