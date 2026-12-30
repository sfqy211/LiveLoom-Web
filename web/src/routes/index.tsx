import { OverviewPage } from "@/components/overview"
import { overviewRangeSchema, type OverviewRange } from "@/lib/api"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { z } from "zod"

/**
 * 首页：全站统计 + 沉浸式焦点舞台（主播搜索位于共享顶栏）。
 *
 * 唯一的 URL 条件是曲线的跨度（`?range=24h|7d|30d`），
 * 这样刷新和分享都能停在同一个视角上。
 */
function HomeRoute() {
  const { range } = Route.useSearch()
  const navigate = useNavigate()

  return (
    <OverviewPage
      range={range ?? "24h"}
      onRangeChange={(next) => {
        void navigate({ to: "/", search: { range: next }, replace: true })
      }}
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
