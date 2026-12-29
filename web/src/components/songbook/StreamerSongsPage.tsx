import { Link } from "@tanstack/react-router"
import { ArrowUpRight, Loader2, RotateCcw } from "lucide-react"
import { useEffect, useEffectEvent, useId, useState, type ReactNode } from "react"
import {
  ChromeButton,
  PageContainer,
  SearchField,
  SegmentedControl,
  StateView,
} from "@/components/glass"
import {
  useSongbookOccurrences,
  useSongbookSong,
  useSongbookSongs,
  useStreamerProfile,
  type SongSort,
  type SongbookOccurrence,
  type SongbookSongSummary,
} from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatTime } from "@/lib/format"
import { StreamerHeader, StreamerLoading, StreamerTopBar, StreamerUnavailable } from "@/components/streamers/StreamerHeader"
import { InlineError } from "@/components/session/InlineError"
import { IdentificationBadge } from "./IdentificationBadge"
import {
  absoluteStart,
  describeOffset,
  describeSongbookError,
  languageLabel,
  SONG_SORT_OPTIONS,
} from "./songbook-copy"

/** 输入停顿这么久才把搜索词写进 URL。 */
const SEARCH_DELAY_MS = 250

/** 接口对搜索词的上限；超出的部分在写进 URL 之前截掉，否则整条搜索词会被路由的校验丢弃。 */
const QUERY_MAX_LENGTH = 100

/** 和「场次」页签用同一份资料缓存（同一个缓存键），切页签时头部不用重新加载。 */
const PROFILE_DAYS = 365

export interface StreamerSongsPageProps {
  /** 路径里的主播 UID（已校验）。 */
  uid: string
  /** URL 上的搜索词（已校验，最长 100 字符）。 */
  query?: string
  sort: SongSort
  /** 选中的曲库条目；没有选中就不展开明细。 */
  selectedSong?: string
  onQueryChange: (query: string | undefined) => void
  onSortChange: (sort: SongSort) => void
  onSelectSong: (librarySongId: string | undefined) => void
  /** 站内导航。 */
  nav: ReactNode
}

/**
 * 歌单页：这位主播唱过的歌（搜索、排序、加载更多）+ 选中歌曲的「在哪些场唱过」。
 * 五种状态：加载骨架 / 空 / 错误重试 / 正常 / 无搜索结果。
 */
export function StreamerSongsPage({
  uid, query, sort, selectedSong, onQueryChange, onSortChange, onSelectSong, nav,
}: StreamerSongsPageProps) {
  const profile = useStreamerProfile(uid, { days: PROFILE_DAYS })
  const streamer = profile.data?.streamer
  const songs = useSongbookSongs(uid, { q: query, sort })
  // 窄屏时明细卡片在列表下面，选中歌曲后要滚到它
  const detailId = useId()

  // 路由的 head() 拿不到查询数据，只能给兜底标题；资料回来之后再换成「主播名的歌单」。
  const title = streamer ? `${streamer.streamer_name.trim() || `UID ${uid}`}的歌单 · 万象台` : null
  useEffect(() => {
    if (title) document.title = title
  }, [title])

  if (profile.isError && profile.error) {
    return (
      <>
        <StreamerTopBar nav={nav} />
        <PageContainer>
          <StreamerUnavailable uid={uid} error={profile.error} onRetry={() => void profile.refetch()} />
        </PageContainer>
      </>
    )
  }

  if (profile.isPending || !streamer) {
    return (
      <>
        <StreamerTopBar nav={nav} />
        <PageContainer>
          <StreamerLoading tab="songs" />
        </PageContainer>
      </>
    )
  }

  return (
    <>
      <StreamerTopBar nav={nav} />
      <StreamerHeader streamer={streamer} tab="songs" />
      <PageContainer className="pt-4 sm:pt-5">
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,32rem)]">
          <SongList
            query={query}
            sort={sort}
            selectedSong={selectedSong}
            detailId={detailId}
            onQueryChange={onQueryChange}
            onSortChange={onSortChange}
            onSelectSong={onSelectSong}
            songs={songs}
          />
          <div id={detailId} className="min-w-0 scroll-mt-20 lg:sticky lg:top-20 lg:border-l lg:border-separator lg:pl-6">
            {selectedSong ? (
              <SongDetail key={selectedSong} librarySongId={selectedSong} />
            ) : (
              <aside aria-label="歌曲明细" className="border-t border-separator pt-4 lg:border-t-0 lg:pt-1">
                <h2 className="text-body font-semibold text-label">在哪些场唱过</h2>
                <p className="mt-1 text-footnote text-label-secondary">
                  在列表里选一首歌，这里会列出它在哪些场次里唱过，每一场都能直接跳到开唱的那一刻。
                </p>
              </aside>
            )}
          </div>
        </div>
      </PageContainer>
    </>
  )
}

type SongsQuery = ReturnType<typeof useSongbookSongs>

interface SongListProps {
  query?: string
  sort: SongSort
  selectedSong?: string
  /** 明细卡片的元素 id，窄屏下选中歌曲后滚过去。 */
  detailId: string
  songs: SongsQuery
  onQueryChange: (query: string | undefined) => void
  onSortChange: (sort: SongSort) => void
  onSelectSong: (librarySongId: string | undefined) => void
}

/** 搜索框 + 排序 + 合计，下面是歌曲列表。窄屏时明细卡片排在它下面，选中后滚过去。 */
function SongList({
  query, sort, selectedSong, detailId, songs, onQueryChange, onSortChange, onSelectSong,
}: SongListProps) {
  const urlQuery = query ?? ""
  // 输入框里是草稿，URL 上是已生效的搜索词。两者对不上时以 URL 为准（浏览器后退、别人改了地址栏）；
  // 用户正在输入时草稿优先，哪怕 URL 落后一个防抖周期。
  const [draft, setDraft] = useState(() => ({ value: urlQuery, base: urlQuery }))
  const input = draft.base === urlQuery || draft.value.trim() === urlQuery ? draft.value : urlQuery
  const [composing, setComposing] = useState(false)
  const term = input.trim()
  const total = songs.total

  const apply = useEffectEvent(() => {
    if (!composing && term !== urlQuery) onQueryChange(term ? term.slice(0, QUERY_MAX_LENGTH) : undefined)
  })
  useEffect(() => {
    if (composing || term === urlQuery) return
    // 清空立刻生效，输入则等停顿
    const timer = window.setTimeout(apply, term ? SEARCH_DELAY_MS : 0)
    return () => window.clearTimeout(timer)
  }, [term, urlQuery, composing])

  // 窄屏时明细在列表下方：换了选中的歌就滚过去，不然点了没有反应
  useEffect(() => {
    const target = document.getElementById(detailId)
    if (!selectedSong || !target || window.matchMedia("(min-width: 64rem)").matches) return
    target.scrollIntoView?.({ block: "start" })
  }, [selectedSong, detailId])

  let body: ReactNode
  if (songs.isPending) {
    body = <StateView state="loading" rows={6} />
  } else if (songs.isError && songs.error) {
    const copy = describeSongbookError(songs.error)
    body = (
      <StateView
        state="error"
        title={copy.title}
        description={copy.description}
        action={
          <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void songs.refetch()}>
            重试
          </ChromeButton>
        }
      />
    )
  } else if (songs.items.length === 0) {
    body = (
      <StateView
        state="empty"
        title={term ? "没有找到这样的歌" : "这位主播还没有识别出的歌曲"}
        description={
          term
            ? `没有歌名或歌手里带「${term}」的歌。可以换个关键词，或者清除搜索。`
            : "演唱片段被识别成曲库里的歌之后才会出现在这里。识别需要一些时间，稍后再来看看。"
        }
        action={
          term ? <ChromeButton onClick={() => onQueryChange(undefined)}>清除关键词</ChromeButton> : undefined
        }
      />
    )
  } else {
    body = (
      <>
        <ul
          role="list"
          className="divide-y divide-separator border-y border-separator"
          aria-busy={songs.isPlaceholderData || undefined}
        >
          {songs.items.map((song) => (
            <SongRow
              key={song.library_song_id}
              song={song}
              selected={song.library_song_id === selectedSong}
              onSelect={() => onSelectSong(song.library_song_id === selectedSong ? undefined : song.library_song_id)}
            />
          ))}
        </ul>
        {songs.hasNextPage ? (
          <div className="mt-4 flex justify-center">
            <ChromeButton variant="filled" disabled={songs.isFetchingNextPage} onClick={songs.fetchNextPage}>
              {songs.isFetchingNextPage ? "正在加载…" : "加载更多"}
            </ChromeButton>
          </div>
        ) : songs.pages.length > 1 ? (
          <p role="status" className="mt-4 text-center text-footnote text-label-tertiary">已经到底了</p>
        ) : null}
      </>
    )
  }

  return (
    <section aria-labelledby="songbook-heading" className="min-w-0 scroll-mt-20">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-baseline gap-3">
          <h2 id="songbook-heading" className="text-title-3 text-label">演唱过的歌曲</h2>
          <p className="text-footnote tabular-nums text-label-secondary" aria-live="polite">
            {songs.isPlaceholderData && <Loader2 className="mr-1 inline size-3.5 animate-spin" aria-hidden="true" />}
            {total !== undefined ? `共 ${formatCount(total)} 首` : "正在统计"}
          </p>
        </div>
        <div role="group" aria-label="歌单筛选" className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <div
            className="min-w-0 flex-1 basis-48 sm:max-w-xs"
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
          >
            <SearchField
              aria-label="搜索歌曲"
              placeholder="搜索歌名或歌手"
              value={input}
              onChange={(next) => setDraft({ value: next, base: urlQuery })}
              onSubmit={(value) => {
                const next = value.trim().slice(0, QUERY_MAX_LENGTH)
                if (next !== urlQuery) onQueryChange(next || undefined)
              }}
            />
          </div>
          <SegmentedControl
            aria-label="歌曲排序"
            mode="buttons"
            size="sm"
            options={SONG_SORT_OPTIONS}
            value={sort}
            onChange={onSortChange}
          />
        </div>
      </div>
      <div className="mt-3">{body}</div>
    </section>
  )
}

function SongRow({ song, selected, onSelect }: { song: SongbookSongSummary; selected: boolean; onSelect: () => void }) {
  const language = languageLabel(song.language)
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="flex w-full cursor-pointer items-center gap-3 border-l-2 border-transparent px-3 py-2.5 text-left transition-colors hover:bg-row-hover aria-pressed:border-tint aria-pressed:bg-row-active focus-visible:outline-tint sm:px-3.5"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="break-all text-body font-semibold text-label">{song.title}</span>
            <span className="min-w-0 break-all text-footnote text-label-secondary">{song.artist}</span>
            {language && (
              <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">{language}</span>
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-caption tabular-nums text-label-secondary">
            <span>演唱 {formatCount(song.sing_count)} 次 · {formatCount(song.session_count)} 场</span>
            <span>
              最近演唱 {formatDayLabel(formatDay(song.last_sung_at_ms))} {formatTime(song.last_sung_at_ms, false)}
            </span>
          </span>
        </span>
      </button>
    </li>
  )
}

/** 选中歌曲的明细：累计数字 + 在哪些场唱过（每条跳到场次的对应时刻）。 */
function SongDetail({ librarySongId }: { librarySongId: string }) {
  const song = useSongbookSong(librarySongId)
  const occurrences = useSongbookOccurrences(librarySongId)
  const latest = occurrences.items[0]

  return (
    <aside aria-label="歌曲明细" className="min-w-0 border-t border-separator pt-4 lg:border-t-0 lg:pt-1">
      {song.isPending ? (
        <StateView state="loading" rows={4} className="p-0 shadow-none" />
      ) : song.isError && song.error ? (
        <StateView
          state={song.error.kind === "missing" ? "empty" : "error"}
          headingLevel={2}
          title={song.error.kind === "missing" ? "找不到这首歌" : describeSongbookError(song.error, "歌曲").title}
          description={
            song.error.kind === "missing"
              ? "它可能刚从曲库里删除。可以换一首歌。"
              : describeSongbookError(song.error, "歌曲").description
          }
          action={song.error.kind === "missing" ? undefined : (
            <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void song.refetch()}>重试</ChromeButton>
          )}
        />
      ) : song.data ? (
        <>
          <h2 className="break-all text-title-3 text-label">{song.data.title}</h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-2 text-footnote text-label-secondary">
            <span>{song.data.artist.trim() || "歌手未知"}</span>
            {song.data.language && (
              <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption">{languageLabel(song.data.language)}</span>
            )}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
            <div>
              <dd className="text-body font-semibold tabular-nums text-label">{formatCount(song.data.sing_count)}</dd>
              <dt className="text-caption text-label-secondary">累计演唱</dt>
            </div>
            <div>
              <dd className="text-body font-semibold tabular-nums text-label">{formatCount(song.data.session_count)}</dd>
              <dt className="text-caption text-label-secondary">覆盖场次</dt>
            </div>
            <div>
              <dd className="text-body font-semibold tabular-nums text-label">
                {formatDayLabel(formatDay(song.data.first_sung_at_ms))}
              </dd>
              <dt className="text-caption text-label-secondary">首次演唱</dt>
            </div>
            <div>
              <dd className="text-body font-semibold tabular-nums text-label">
                {formatDayLabel(formatDay(song.data.last_sung_at_ms))}
              </dd>
              <dt className="text-caption text-label-secondary">最近演唱</dt>
            </div>
          </dl>

          <h3 className="mt-5 text-body font-semibold text-label">在哪些场唱过</h3>
          {occurrences.isPending ? (
            <StateView state="loading" rows={3} className="mt-2 p-0 shadow-none" />
          ) : occurrences.isError && occurrences.error ? (
            <InlineError
              message={`演唱记录没能取回来。${describeSongbookError(occurrences.error, "演唱记录").description}`}
              onRetry={() => void occurrences.refetch()}
            />
          ) : occurrences.items.length === 0 ? (
            <p className="mt-2 text-footnote text-label-secondary">这首歌还没有可以回看的场次。</p>
          ) : (
            <>
              <ol className="mt-2 divide-y divide-separator">
                {occurrences.items.map((occurrence) => (
                  <OccurrenceRow key={`${occurrence.session_id}:${occurrence.start_ms}`} occurrence={occurrence} />
                ))}
              </ol>
              {occurrences.hasNextPage ? (
                <div className="mt-2 flex justify-center">
                  <ChromeButton size="sm" variant="filled" disabled={occurrences.isFetchingNextPage} onClick={occurrences.fetchNextPage}>
                    {occurrences.isFetchingNextPage ? "正在加载…" : "加载更多"}
                  </ChromeButton>
                </div>
              ) : occurrences.pages.length > 1 ? (
                <p role="status" className="mt-2 text-center text-caption text-label-tertiary">已经到底了</p>
              ) : null}
            </>
          )}

          {latest && (
            <Link
              to="/sessions/$sessionId"
              params={{ sessionId: latest.session_id }}
              search={{ at: absoluteStart(latest.live_start_ms, latest.start_ms) }}
              className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-full bg-fill px-4 text-subhead font-medium text-label transition-colors hover:bg-fill-strong focus-visible:outline-tint"
            >
              <ArrowUpRight className="size-4" aria-hidden="true" />
              打开场次详情
            </Link>
          )}
        </>
      ) : null}
    </aside>
  )
}

/** 一条演唱记录：整行是到场次对应时刻的链接。 */
function OccurrenceRow({ occurrence }: { occurrence: SongbookOccurrence }) {
  const at = absoluteStart(occurrence.live_start_ms, occurrence.start_ms)
  return (
    <li>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: occurrence.session_id }}
        search={{ at }}
        className="-mx-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2.5 transition-colors hover:bg-row-hover focus-visible:outline-tint"
      >
        <span className="min-w-0 flex-1 basis-48">
          <span className="block truncate text-subhead font-medium text-label">
            {occurrence.session_title.trim() || "未填写标题的直播"}
          </span>
          <span className="block text-caption tabular-nums text-label-secondary">
            {formatDayLabel(formatDay(occurrence.live_start_ms))} · {describeOffset(at - occurrence.live_start_ms)} · 北京时间 {formatTime(at, true)}
          </span>
        </span>
        <IdentificationBadge status={occurrence.status} />
      </Link>
    </li>
  )
}
