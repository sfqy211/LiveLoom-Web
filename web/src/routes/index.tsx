import { OverviewPage } from "@/components/overview"
import { SiteNav } from "@/components/glass"
import { SITE_NAV } from "@/lib/nav"
import { overviewRangeSchema, type OverviewRange } from "@/lib/api"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { z } from "zod"
import { useCallback } from "react"

/**
 * 首页：全站统计 + 边打边搜的主播搜索。
 *
 * 唯一的 URL 条件是曲线的跨度（`?range=24h|7d|30d`），
 * 这样刷新和分享都能停在同一个视角上。
 */
function HomeRoute() {
  const { range } = Route.useSearch()
  const navigate = useNavigate()

  const onOpenStreamer = useCallback(
    (uid: string) => {
      void navigate({
        to: "/streamers/$uid",
        params: { uid },
        search: { range: "30" },
      })
    },
    [navigate],
  )

  return (
    <OverviewPage
      onOpenStreamer={onOpenStreamer}
      range={range ?? "24h"}
      onRangeChange={(next) => {
        void navigate({ to: "/", search: { range: next }, replace: true })
      }}
      nav={<SiteNav items={SITE_NAV} />}
    />
  )
}

export const Route = createFileRoute("/")({
  // 跨度非法时退回 24h，不把访客挡在报错页外面
  validateSearch: (search): { range?: OverviewRange } =>
    z.object({ range: overviewRangeSchema.optional() }).catch({}).parse(search),
  head: () => ({
    meta: [
      { title: "万象台 · B 站直播文字归档" },
      {
        name: "description",
        content:
          "万象台收录 B 站直播的弹幕、礼物与在线人数。按主播名、UID 或直播间号找到某位主播，回看他录过的每一场。",
      },
    ],
  }),
  component: HomeRoute,
})
