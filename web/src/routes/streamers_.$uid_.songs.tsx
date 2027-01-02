import { SiteNav } from "@/components/glass"
import { StreamerSongsPage } from "@/components/songbook"
import { InvalidStreamerUid } from "@/components/streamers"
import { SITE_NAV } from "@/lib/nav"
import { parseStreamerUid, songbookSearchSchema, type SongbookSearch } from "@/lib/api"
import { createFileRoute } from "@tanstack/react-router"

/**
 * 歌单页的接线：`/streamers/{uid}/songs`。
 *
 * - `q`：搜索词（输入停顿后写入 URL）；
 * - `sort`：count（默认，URL 上不写）/ recent / title；
 * - `song`：选中的曲库条目，展开「在哪些场唱过」。
 */
function StreamerSongsRoute() {
  const { uid } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const parsed = parseStreamerUid(uid)

  // 路径里不是 UID：不用去问服务端，直接按找不到处理
  if (!parsed) return <InvalidStreamerUid nav={<SiteNav items={SITE_NAV} />} />

  return (
    <StreamerSongsPage
      key={parsed}
      uid={parsed}
      view={search.view}
      query={search.q}
      tag={search.tag}
      sort={search.sort ?? "count"}
      selectedItem={search.item}
      selectedSong={search.song}
      onViewChange={(view) => {
        void navigate({
          search: (prev) => ({
            ...prev,
            view,
            tag: view === "sung" ? undefined : prev.tag,
            item: view === "sung" ? undefined : prev.item,
            song: view === "repertoire" ? undefined : prev.song,
          }),
          resetScroll: false,
        })
      }}
      onQueryChange={(q) => {
        void navigate({ search: (prev) => ({ ...prev, q }), replace: true, resetScroll: false })
      }}
      onTagChange={(tag) => {
        void navigate({ search: (prev) => ({ ...prev, tag }), resetScroll: false })
      }}
      onSortChange={(sort) => {
        // 「演唱最多」是默认值，不写进地址栏
        void navigate({
          search: (prev) => ({ ...prev, sort: sort === "count" ? undefined : sort }),
          resetScroll: false,
        })
      }}
      onSelectItem={(item) => {
        void navigate({ search: (prev) => ({ ...prev, item }), resetScroll: false })
      }}
      onSelectSong={(song) => {
        void navigate({ search: (prev) => ({ ...prev, song }), resetScroll: false })
      }}
      nav={<SiteNav items={SITE_NAV} />}
    />
  )
}

export const Route = createFileRoute("/streamers_/$uid_/songs")({
  // 非法值由 schema 丢弃，不把访客挡在报错页外
  validateSearch: (search): SongbookSearch => songbookSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "歌单 · 万象台" }] }),
  component: StreamerSongsRoute,
})
