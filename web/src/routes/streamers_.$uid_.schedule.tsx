import { SiteNav } from "@/components/glass"
import { StreamerSchedulePage } from "@/components/songbook"
import { InvalidStreamerUid } from "@/components/streamers"
import { SITE_NAV } from "@/lib/nav"
import { parseStreamerUid, scheduleSearchSchema, type ScheduleSearch } from "@/lib/api"
import { beijingMonth, loadedAtMs } from "@/components/songbook/songbook-copy"
import { createFileRoute } from "@tanstack/react-router"

/**
 * 日程页的接线：`/streamers/{uid}/schedule`。
 *
 * - `month`：正在看的月份（北京时间 YYYY-MM），没写就是本月；
 * - `day`：选中的日期，没写就看这个月最近一个有场次的日期。
 * 链接里只写了 `day` 时，月份跟着那一天的月份走，不然日历和清单对不上。
 */
function StreamerScheduleRoute() {
  const { uid } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const parsed = parseStreamerUid(uid)

  // 路径里不是 UID：不用去问服务端，直接按找不到处理
  if (!parsed) return <InvalidStreamerUid nav={<SiteNav items={SITE_NAV} />} />

  // 「本月」取页面加载那一刻的：渲染里不能读 Date.now()；页内的「回到本月」按钮是现算的
  const month = search.month ?? (search.day ? search.day.slice(0, 7) : beijingMonth(loadedAtMs))

  return (
    <StreamerSchedulePage
      key={parsed}
      uid={parsed}
      month={month}
      day={search.day}
      onMonthChange={(next) => {
        // 换月份是明确的动作：清掉选中的日期，回到那个月最近的一天
        void navigate({ search: (prev) => ({ ...prev, month: next, day: undefined }), resetScroll: false })
      }}
      onDayChange={(day) => {
        void navigate({ search: (prev) => ({ ...prev, day }), resetScroll: false })
      }}
      nav={<SiteNav items={SITE_NAV} />}
    />
  )
}

export const Route = createFileRoute("/streamers_/$uid_/schedule")({
  // 非法值由 schema 丢弃，不把访客挡在报错页外
  validateSearch: (search): ScheduleSearch => scheduleSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "日程 · 万象台" }] }),
  component: StreamerScheduleRoute,
})
