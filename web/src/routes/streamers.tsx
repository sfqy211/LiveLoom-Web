import { StreamersPage } from "@/components/streamers"
import { SiteNav } from "@/components/glass"
import { streamersSearchSchema, type StreamersSearch } from "@/lib/api"
import { SITE_NAV } from "@/lib/nav"
import { createFileRoute } from "@tanstack/react-router"
import { useCallback } from "react"

/**
 * 主播名录的接线。
 *
 * `q` 是搜索词（主播名 / UID / 直播间号），输入停顿后写进 URL。
 * 名录本身只是「有哪些人」的一览：搜到唯一一位时页面会把他挑出来，
 * 这里负责跳进他的详情页（`/streamers/{uid}`）——单人的场次和活跃度都在那边。
 */
function StreamersRoute() {
  const filters = Route.useSearch()
  const navigate = Route.useNavigate()

  const onQueryCommit = useCallback(
    (query: string | undefined) => {
      void navigate({
        to: "/streamers",
        // 只改搜索词，保留当前社团 / 分区筛选：两者是叠加的，不是互斥的
        search: (prev) => ({ ...prev, q: query }),
        // 边打字边收窄：替换当前历史记录，后退不会一格格退字
        replace: true,
      })
    },
    [navigate],
  )

  const onFilterChange = useCallback(
    (next: { org?: string; division?: string; scope?: "unclassified" }) => {
      void navigate({
        to: "/streamers",
        search: (prev) => ({
          q: prev.q,
          org: next.org,
          division: next.division,
          scope: next.scope,
        }),
      })
    },
    [navigate],
  )

  const onOpenStreamer = useCallback(
    (uid: string) => {
      // 打开某一位是明确的步骤：后退应该能回到名录
      void navigate({
        to: "/streamers/$uid",
        params: { uid },
        search: { range: "30" },
      })
    },
    [navigate],
  )

  return (
    <StreamersPage
      filters={filters}
      onQueryCommit={onQueryCommit}
      onOpenStreamer={onOpenStreamer}
      onFilterChange={onFilterChange}
      nav={<SiteNav items={SITE_NAV} />}
    />
  )
}

export const Route = createFileRoute("/streamers")({
  validateSearch: (search): StreamersSearch => streamersSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "主播名录 · 万象台" }] }),
  component: StreamersRoute,
})
