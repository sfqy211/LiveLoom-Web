import { SiteNav, StateView, ChromeLink, TopBar, PageContainer } from "@/components/glass"
import { StreamerDetailPage } from "@/components/streamers"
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

  return (
    <StreamerDetailPage
      uid={parsed}
      range={search.range ?? "30"}
      day={search.day}
      page={(search.page ?? 1) - 1}
      onRangeChange={(range) => {
        // 换时间段是明确的动作，回到第一页。
        // 带参数的路由上必须写死 to + params：只给 search 的话路由不知道要更新哪一条。
        void navigate({ to: "/streamers/$uid", params: { uid: parsed }, search: (prev) => ({ ...prev, range, page: undefined }) })
      }}
      onDayChange={(day) => {
        void navigate({ to: "/streamers/$uid", params: { uid: parsed }, search: (prev) => ({ ...prev, day, page: undefined }) })
      }}
      onPageChange={(page) => {
        // 页码从 0 开始，URL 上写 1 起，读起来更自然
        void navigate({ to: "/streamers/$uid", params: { uid: parsed }, search: (prev) => ({ ...prev, page: page + 1 }) })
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
