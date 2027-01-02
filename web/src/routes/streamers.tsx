import { StreamersPage } from "@/components/streamers"
import { streamersSearchSchema, type StreamersSearch } from "@/lib/api"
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

  const onLiveOnlyChange = useCallback(
    (live: boolean) => {
      void navigate({
        search: (prev) => ({ ...prev, live: live ? true : undefined }),
        replace: true,
        resetScroll: false,
      })
    },
    [navigate],
  )

  return <StreamersPage filters={filters} onOpenStreamer={onOpenStreamer} onLiveOnlyChange={onLiveOnlyChange} />
}

export const Route = createFileRoute("/streamers")({
  validateSearch: (search): StreamersSearch => streamersSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "主播名录 · 万象台" }] }),
  component: StreamersRoute,
})
