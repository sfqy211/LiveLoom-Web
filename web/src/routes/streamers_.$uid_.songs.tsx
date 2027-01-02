import { SiteNav } from "@/components/glass"
import { StreamerSongsPage } from "@/components/songbook"
import { InvalidStreamerUid } from "@/components/streamers"
import { SITE_NAV } from "@/lib/nav"
import { parseStreamerUid, songbookSearchSchema, type SongbookSearch } from "@/lib/api"
import { createFileRoute } from "@tanstack/react-router"

/**
 * 歌单页的接线：`/streamers/{uid}/songs`。
 *
 * - `q`：搜索词；
 * - `tag`：标签筛选；
 * - `sort`：default（推荐，URL 上不写）/ count / recent / title；
 * - `page`：分页展示模式下的页码（1 不写进 URL）；
 * - `song`：点击歌曲后弹出的历史演唱记录弹窗。
 */
function StreamerSongsRoute() {
  const { uid } = Route.useParams()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const parsed = parseStreamerUid(uid)

  if (!parsed) return <InvalidStreamerUid nav={<SiteNav items={SITE_NAV} />} />

  return (
    <StreamerSongsPage
      key={parsed}
      uid={parsed}
      query={search.q}
      tag={search.tag}
      sort={search.sort ?? "default"}
      page={search.page ?? 1}
      selectedSong={search.song}
      onQueryChange={(q) => {
        void navigate({ search: (prev) => ({ ...prev, q, page: undefined }), replace: true, resetScroll: false })
      }}
      onTagChange={(tag) => {
        void navigate({ search: (prev) => ({ ...prev, tag, page: undefined }), resetScroll: false })
      }}
      onSortChange={(sort) => {
        void navigate({
          search: (prev) => ({ ...prev, sort: sort === "default" ? undefined : sort, page: undefined }),
          resetScroll: false,
        })
      }}
      onPageChange={(page) => {
        void navigate({
          search: (prev) => ({ ...prev, page: page > 1 ? page : undefined }),
          resetScroll: true,
        })
      }}
      onSelectSong={(song) => {
        void navigate({ search: (prev) => ({ ...prev, song }), resetScroll: false })
      }}
      nav={<SiteNav items={SITE_NAV} />}
    />
  )
}

export const Route = createFileRoute("/streamers_/$uid_/songs")({
  validateSearch: (search): SongbookSearch => songbookSearchSchema.parse(search),
  head: () => ({ meta: [{ title: "歌单 · 万象台" }] }),
  component: StreamerSongsRoute,
})
