import { OverviewPage } from "@/components/overview"
import { SiteNav } from "@/components/glass"
import { SITE_NAV } from "@/lib/nav"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { useCallback } from "react"

/**
 * 首页：全站统计 + 边打边搜的主播搜索。
 *
 * 搜索不再是「提交关键词跳去名录」，而是选中候选直接进主播详情页。
 * 首页没有任何 URL 条件，也就没有 search 校验。
 */
function HomeRoute() {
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
    <OverviewPage onOpenStreamer={onOpenStreamer} nav={<SiteNav items={SITE_NAV} />} />
  )
}

export const Route = createFileRoute("/")({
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
