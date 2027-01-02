import { Link } from "@tanstack/react-router"
import { ArrowUpRight, ChevronLeft, ChevronRight, RotateCcw, Star } from "lucide-react"
import { useEffect, useEffectEvent, useMemo, useState, type ReactNode } from "react"
import {
  ChromeButton,
  PageContainer,
  SearchField,
  SegmentedControl,
  StateView,
} from "@/components/glass"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import {
  useSongbookOccurrences,
  useSongbookSong,
  useSongbookSongs,
  useStreamerProfile,
  useStreamerRepertoire,
  type RepertoireSort,
  type SongbookOccurrence,
} from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatTime } from "@/lib/format"
import { recordRecentStreamer } from "@/lib/recent-visits"
import { StreamerHeader, StreamerLoading, StreamerTopBar, StreamerUnavailable } from "@/components/streamers/StreamerHeader"
import { InlineError } from "@/components/session/InlineError"
import { IdentificationBadge } from "./IdentificationBadge"
import {
  absoluteStart,
  describeOffset,
  describeSongbookError,
  languageLabel,
} from "./songbook-copy"

const SEARCH_DELAY_MS = 200
const QUERY_MAX_LENGTH = 100
const PROFILE_DAYS = 365

const SORT_OPTIONS: ReadonlyArray<{ value: RepertoireSort; label: string }> = [
  { value: "default", label: "推荐" },
  { value: "count", label: "演唱最多" },
  { value: "recent", label: "最近演唱" },
  { value: "title", label: "歌名" },
]

interface UnifiedSong {
  /** 歌单条目的 id 或曲库 library_song_id。 */
  id: string
  /** 关联的曲库条目 ID（存在时可查历史演唱记录）。 */
  librarySongId: string | null
  title: string
  artist: string
  language: string | null
  tags: string[]
  remark: string
  clipUrl: string | null
  featured: boolean
  singCount: number
  sessionCount: number
  firstSungAtMs: number | null
  lastSungAtMs: number | null
  updatedAtMs: number
}

export interface StreamerSongsPageProps {
  /** 路径里的主播 UID（已校验）。 */
  uid: string
  query?: string
  tag?: string
  sort: RepertoireSort
  /** 分页展示模式下的当前页码，从 1 开始。 */
  page: number
  /** 选中的歌曲（匹配 id 或 library_song_id）；有值时弹出历史演唱记录对话框。 */
  selectedSong?: string
  onQueryChange: (query: string | undefined) => void
  onTagChange: (tag: string | undefined) => void
  onSortChange: (sort: RepertoireSort) => void
  onPageChange: (page: number) => void
  onSelectSong: (songId: string | undefined) => void
  nav: ReactNode
}

/**
 * 极简歌单页：将主播「会唱歌单」与识别到的历史演唱合并为单列列表。
 * 默认不占右侧栏；点击任一歌曲后弹窗展示备注、歌切与历史演唱场次。
 */
export function StreamerSongsPage({
  uid,
  query,
  tag,
  sort,
  page,
  selectedSong,
  onQueryChange,
  onTagChange,
  onSortChange,
  onPageChange,
  onSelectSong,
  nav,
}: StreamerSongsPageProps) {
  const profile = useStreamerProfile(uid, { days: PROFILE_DAYS })
  const streamer = profile.data?.streamer
  const repertoire = useStreamerRepertoire(uid)
  const sung = useSongbookSongs(uid, { sort: "count" })

  const urlQuery = query ?? ""
  const [draft, setDraft] = useState(() => ({ value: urlQuery, base: urlQuery }))
  const input = draft.base === urlQuery || draft.value.trim() === urlQuery ? draft.value : urlQuery
  const [composing, setComposing] = useState(false)
  const term = input.trim()

  const applyQuery = useEffectEvent(() => {
    if (!composing && term !== urlQuery) {
      onQueryChange(term ? term.slice(0, QUERY_MAX_LENGTH) : undefined)
    }
  })
  useEffect(() => {
    if (composing || term === urlQuery) return
    const timer = window.setTimeout(applyQuery, term ? SEARCH_DELAY_MS : 0)
    return () => window.clearTimeout(timer)
  }, [term, urlQuery, composing])

  const pageTitle = streamer ? `${streamer.streamer_name.trim() || `UID ${uid}`}的歌单 · 万象台` : null
  useEffect(() => {
    if (pageTitle) document.title = pageTitle
  }, [pageTitle])

  const visitedUid = streamer?.streamer_uid
  useEffect(() => {
    if (visitedUid) recordRecentStreamer(visitedUid)
  }, [visitedUid])

  const { allSongs, allTags } = useMemo(() => {
    const merged: UnifiedSong[] = []
    const seenLibrary = new Set<string>()
    const tagSet = new Set<string>()

    for (const item of repertoire.data?.items ?? []) {
      if (item.library_song_id) seenLibrary.add(item.library_song_id)
      for (const t of item.tags) tagSet.add(t)
      merged.push({
        id: item.id,
        librarySongId: item.library_song_id,
        title: item.title,
        artist: item.artist,
        language: item.language,
        tags: item.tags,
        remark: item.remark,
        clipUrl: item.clip_url,
        featured: item.featured,
        singCount: item.sing_count,
        sessionCount: item.session_count,
        firstSungAtMs: item.first_sung_at_ms,
        lastSungAtMs: item.last_sung_at_ms,
        updatedAtMs: item.updated_at_ms,
      })
    }

    for (const item of sung.items) {
      if (seenLibrary.has(item.library_song_id)) continue
      seenLibrary.add(item.library_song_id)
      merged.push({
        id: item.library_song_id,
        librarySongId: item.library_song_id,
        title: item.title,
        artist: item.artist,
        language: item.language,
        tags: [],
        remark: "",
        clipUrl: null,
        featured: false,
        singCount: item.sing_count,
        sessionCount: item.session_count,
        firstSungAtMs: item.first_sung_at_ms,
        lastSungAtMs: item.last_sung_at_ms,
        updatedAtMs: item.last_sung_at_ms,
      })
    }

    return {
      allSongs: merged,
      allTags: Array.from(tagSet).sort((a, b) => a.localeCompare(b, "zh-Hans-CN")),
    }
  }, [repertoire.data, sung.items])

  const filteredSongs = useMemo(() => {
    const qLower = term.toLowerCase()
    const matched = allSongs.filter((song) => {
      if (tag && !song.tags.includes(tag)) return false
      if (!qLower) return true
      return (
        song.title.toLowerCase().includes(qLower)
        || song.artist.toLowerCase().includes(qLower)
        || song.remark.toLowerCase().includes(qLower)
        || song.tags.some((t) => t.toLowerCase().includes(qLower))
      )
    })

    return [...matched].sort((a, b) => {
      if (sort === "count") {
        return (
          b.singCount - a.singCount
          || (b.featured ? 1 : 0) - (a.featured ? 1 : 0)
          || (b.lastSungAtMs ?? -1) - (a.lastSungAtMs ?? -1)
          || a.title.localeCompare(b.title, "zh-Hans-CN")
        )
      }
      if (sort === "recent") {
        return (
          (b.lastSungAtMs ?? -1) - (a.lastSungAtMs ?? -1)
          || b.singCount - a.singCount
          || (b.featured ? 1 : 0) - (a.featured ? 1 : 0)
          || a.title.localeCompare(b.title, "zh-Hans-CN")
        )
      }
      if (sort === "title") {
        return a.title.localeCompare(b.title, "zh-Hans-CN")
      }
      return (
        (b.featured ? 1 : 0) - (a.featured ? 1 : 0)
        || b.singCount - a.singCount
        || b.updatedAtMs - a.updatedAtMs
        || a.title.localeCompare(b.title, "zh-Hans-CN")
      )
    })
  }, [allSongs, term, tag, sort])

  const displayMode = repertoire.data?.settings.display_mode ?? "all"
  const pageSize = Math.min(200, Math.max(10, repertoire.data?.settings.page_size ?? 30))
  const isPaginated = displayMode === "paginated"
  const pageCount = isPaginated ? Math.max(1, Math.ceil(filteredSongs.length / pageSize)) : 1
  const currentPage = Math.min(Math.max(1, page), pageCount)
  const visibleSongs = isPaginated
    ? filteredSongs.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    : filteredSongs

  const selectedEntry = selectedSong
    ? allSongs.find((song) => song.id === selectedSong || song.librarySongId === selectedSong)
    : undefined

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

  const isLoading = repertoire.isPending && sung.isPending
  const bothErrored = repertoire.isError && sung.isError
  const emptyWithError = allSongs.length === 0 && (repertoire.isError || sung.isError)
  const activeError = repertoire.error ?? sung.error

  let body: ReactNode
  if (isLoading) {
    body = <StateView state="loading" rows={6} />
  } else if ((bothErrored || emptyWithError) && activeError) {
    const copy = describeSongbookError(activeError)
    body = (
      <StateView
        state="error"
        title={copy.title}
        description={copy.description}
        action={
          <ChromeButton
            variant="filled"
            icon={<RotateCcw />}
            onClick={() => {
              void repertoire.refetch()
              sung.refetch()
            }}
          >
            重试
          </ChromeButton>
        }
      />
    )
  } else if (filteredSongs.length === 0) {
    const hasFilter = Boolean(term || tag)
    body = (
      <StateView
        state="empty"
        title={hasFilter ? "没有找到这样的歌" : "这位主播还没有歌单数据"}
        description={
          hasFilter
            ? "可以换个关键词、切换标签，或者清除筛选。"
            : "录入歌单或在直播中识别到演唱后，歌曲会出现在这里。"
        }
        action={
          hasFilter ? (
            <ChromeButton
              onClick={() => {
                setDraft({ value: "", base: "" })
                onQueryChange(undefined)
                onTagChange(undefined)
              }}
            >
              清除筛选
            </ChromeButton>
          ) : undefined
        }
      />
    )
  } else {
    body = (
      <>
        <ul role="list" className="divide-y divide-separator border-y border-separator">
          {visibleSongs.map((song) => (
            <SongRow
              key={song.id}
              song={song}
              onSelect={() => onSelectSong(song.librarySongId ?? song.id)}
            />
          ))}
        </ul>
        {isPaginated && pageCount > 1 && (
          <nav aria-label="歌单分页" className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <p className="text-footnote tabular-nums text-label-tertiary">
              第 {currentPage} / {pageCount} 页（每页 {pageSize} 首）
            </p>
            <div className="flex items-center gap-2">
              <ChromeButton
                icon={<ChevronLeft />}
                aria-label="上一页"
                disabled={currentPage <= 1}
                onClick={() => onPageChange(currentPage - 1)}
              >
                上一页
              </ChromeButton>
              <ChromeButton
                icon={<ChevronRight />}
                aria-label="下一页"
                disabled={currentPage >= pageCount}
                onClick={() => onPageChange(currentPage + 1)}
              >
                下一页
              </ChromeButton>
            </div>
          </nav>
        )}
        {sung.hasNextPage && (
          <div className="mt-4 flex justify-center">
            <ChromeButton variant="filled" disabled={sung.isFetchingNextPage} onClick={sung.fetchNextPage}>
              {sung.isFetchingNextPage ? "正在加载…" : "加载更多"}
            </ChromeButton>
          </div>
        )}
      </>
    )
  }

  return (
    <>
      <StreamerTopBar nav={nav} />
      <StreamerHeader streamer={streamer} tab="songs" />
      <PageContainer className="pt-4 sm:pt-5">
        <section aria-labelledby="songbook-heading" className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex items-baseline gap-3">
              <h2 id="songbook-heading" className="text-title-3 text-label">歌单</h2>
              <p className="text-footnote tabular-nums text-label-secondary" aria-live="polite">
                {isLoading ? "正在加载" : `共 ${formatCount(filteredSongs.length)} 首`}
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
                  placeholder="搜索歌名、歌手或标签"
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
                options={SORT_OPTIONS}
                value={sort}
                onChange={onSortChange}
              />
            </div>
          </div>

          {allTags.length > 0 && (
            <div role="group" aria-label="标签筛选" className="mt-3 flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={!tag}
                onClick={() => onTagChange(undefined)}
                className="cursor-pointer rounded-full border border-separator px-3 py-1 text-caption transition-colors hover:bg-row-hover aria-pressed:border-tint aria-pressed:bg-tint/15 aria-pressed:text-tint"
              >
                全部
              </button>
              {allTags.map((itemTag) => (
                <button
                  key={itemTag}
                  type="button"
                  aria-pressed={tag === itemTag}
                  onClick={() => onTagChange(tag === itemTag ? undefined : itemTag)}
                  className="cursor-pointer rounded-full border border-separator px-3 py-1 text-caption transition-colors hover:bg-row-hover aria-pressed:border-tint aria-pressed:bg-tint/15 aria-pressed:text-tint"
                >
                  {itemTag}
                </button>
              ))}
            </div>
          )}

          <div className="mt-3">{body}</div>
        </section>
      </PageContainer>

      {selectedSong && (
        <SongHistoryDialog
          key={selectedSong}
          uid={uid}
          song={selectedEntry}
          fallbackLibrarySongId={selectedEntry ? undefined : selectedSong}
          onClose={() => onSelectSong(undefined)}
        />
      )}
    </>
  )
}

function SongRow({ song, onSelect }: { song: UnifiedSong; onSelect: () => void }) {
  const language = languageLabel(song.language)
  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-row-hover focus-visible:outline-tint sm:px-3.5"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="break-all text-body font-semibold text-label">{song.title}</span>
            {song.artist && (
              <span className="min-w-0 break-all text-footnote text-label-secondary">{song.artist}</span>
            )}
            {song.featured && (
              <span className="inline-flex items-center gap-1 rounded-sm bg-tint/15 px-1.5 py-0.5 text-caption font-medium text-tint">
                <Star className="size-3 fill-current" aria-hidden="true" />
                招牌
              </span>
            )}
            {language && (
              <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">{language}</span>
            )}
            {song.tags.map((itemTag) => (
              <span key={itemTag} className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">
                {itemTag}
              </span>
            ))}
          </span>
          {song.remark && (
            <span className="mt-0.5 block break-all text-caption text-label-tertiary">{song.remark}</span>
          )}
        </span>

        <span className="flex shrink-0 items-center gap-3 text-right">
          {song.clipUrl && (
            <span className="hidden rounded-sm bg-tint/10 px-1.5 py-0.5 text-caption font-medium text-tint sm:inline">
              歌切
            </span>
          )}
          {song.singCount > 0 ? (
            <span className="text-caption tabular-nums text-label-secondary">
              <span className="font-medium text-label">唱过 {formatCount(song.singCount)} 次</span>
              {song.lastSungAtMs !== null && (
                <span className="hidden sm:block text-label-tertiary">
                  {formatDayLabel(formatDay(song.lastSungAtMs))}
                </span>
              )}
            </span>
          ) : (
            <span className="text-caption text-label-tertiary">暂无记录</span>
          )}
          <ChevronRight className="size-4 text-label-tertiary" aria-hidden="true" />
        </span>
      </button>
    </li>
  )
}

function SongHistoryDialog({
  uid,
  song,
  fallbackLibrarySongId,
  onClose,
}: {
  uid: string
  song?: UnifiedSong
  fallbackLibrarySongId?: string
  onClose: () => void
}) {
  const detailQuery = useSongbookSong(fallbackLibrarySongId ?? "", {
    enabled: Boolean(fallbackLibrarySongId),
    streamerUid: uid,
  })
  const librarySongId = song?.librarySongId ?? (detailQuery.data?.library_song_id ?? null)
  const occurrences = useSongbookOccurrences(librarySongId ?? "", {
    enabled: Boolean(librarySongId),
    streamerUid: uid,
  })
  const latest = occurrences.items[0]

  const title = song?.title ?? detailQuery.data?.title
  const artist = song?.artist ?? detailQuery.data?.artist ?? ""
  const language = languageLabel(song?.language ?? detailQuery.data?.language)
  const tags = song?.tags ?? []
  const remark = song?.remark ?? ""
  const clipUrl = song?.clipUrl ?? null
  const featured = song?.featured ?? false
  const singCount = song?.singCount ?? detailQuery.data?.sing_count ?? 0
  const sessionCount = song?.sessionCount ?? detailQuery.data?.session_count ?? 0
  const firstSungAtMs = song?.firstSungAtMs ?? detailQuery.data?.first_sung_at_ms ?? null
  const lastSungAtMs = song?.lastSungAtMs ?? detailQuery.data?.last_sung_at_ms ?? null

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent showCloseButton={false} className="max-h-[85svh] overflow-y-auto sm:max-w-xl">
        {!song && detailQuery.isPending ? (
          <>
            <DialogTitle>歌曲详情</DialogTitle>
            <DialogDescription>正在加载这首歌的历史演唱记录…</DialogDescription>
            <StateView state="loading" rows={4} className="p-0 shadow-none" />
          </>
        ) : !song && detailQuery.isError && detailQuery.error ? (
          <>
            <DialogTitle>
              {detailQuery.error.kind === "missing" ? "找不到这首歌" : describeSongbookError(detailQuery.error, "歌曲").title}
            </DialogTitle>
            <DialogDescription>
              {detailQuery.error.kind === "missing"
                ? "它可能已从歌单或曲库里移除。"
                : describeSongbookError(detailQuery.error, "歌曲").description}
            </DialogDescription>
            <div className="flex justify-end gap-2">
              {detailQuery.error.kind !== "missing" && (
                <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void detailQuery.refetch()}>
                  重试
                </ChromeButton>
              )}
              <ChromeButton onClick={onClose}>关闭</ChromeButton>
            </div>
          </>
        ) : (
          <>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="break-all">{title ?? "歌曲详情"}</DialogTitle>
                {featured && (
                  <span className="inline-flex items-center gap-1 rounded-sm bg-tint/15 px-1.5 py-0.5 text-caption font-medium text-tint">
                    <Star className="size-3 fill-current" aria-hidden="true" />
                    招牌
                  </span>
                )}
              </div>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-2">
                <span>{artist.trim() || "歌手未知"}</span>
                {language && (
                  <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">{language}</span>
                )}
                {tags.map((itemTag) => (
                  <span key={itemTag} className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">
                    {itemTag}
                  </span>
                ))}
              </DialogDescription>
            </div>

            {remark && (
              <p className="rounded-lg bg-fill/60 px-3 py-2 text-footnote text-label-secondary">
                {remark}
              </p>
            )}

            {singCount > 0 && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                <div>
                  <dd className="text-body font-semibold tabular-nums text-label">{formatCount(singCount)}</dd>
                  <dt className="text-caption text-label-secondary">累计演唱</dt>
                </div>
                <div>
                  <dd className="text-body font-semibold tabular-nums text-label">{formatCount(sessionCount)}</dd>
                  <dt className="text-caption text-label-secondary">覆盖场次</dt>
                </div>
                <div>
                  <dd className="text-body font-semibold tabular-nums text-label">
                    {firstSungAtMs !== null ? formatDayLabel(formatDay(firstSungAtMs)) : "—"}
                  </dd>
                  <dt className="text-caption text-label-secondary">首次演唱</dt>
                </div>
                <div>
                  <dd className="text-body font-semibold tabular-nums text-label">
                    {lastSungAtMs !== null ? formatDayLabel(formatDay(lastSungAtMs)) : "—"}
                  </dd>
                  <dt className="text-caption text-label-secondary">最近演唱</dt>
                </div>
              </dl>
            )}

            <div>
              <h3 className="text-body font-semibold text-label">历史演唱记录</h3>
              {!librarySongId ? (
                <p className="mt-2 text-footnote text-label-secondary">
                  暂未在历史直播中识别到这首歌的演唱记录。
                </p>
              ) : occurrences.isPending ? (
                <StateView state="loading" rows={3} className="mt-2 p-0 shadow-none" />
              ) : occurrences.isError && occurrences.error ? (
                <InlineError
                  message={`演唱记录没能取回来。${describeSongbookError(occurrences.error, "演唱记录").description}`}
                  onRetry={() => void occurrences.refetch()}
                />
              ) : occurrences.items.length === 0 ? (
                <p className="mt-2 text-footnote text-label-secondary">
                  暂未在历史直播中识别到这首歌的演唱记录。
                </p>
              ) : (
                <>
                  <ol className="mt-2 divide-y divide-separator border-y border-separator">
                    {occurrences.items.map((occurrence) => (
                      <OccurrenceRow key={`${occurrence.session_id}:${occurrence.start_ms}`} occurrence={occurrence} />
                    ))}
                  </ol>
                  {occurrences.hasNextPage && (
                    <div className="mt-2 flex justify-center">
                      <ChromeButton size="sm" variant="filled" disabled={occurrences.isFetchingNextPage} onClick={occurrences.fetchNextPage}>
                        {occurrences.isFetchingNextPage ? "正在加载…" : "加载更多"}
                      </ChromeButton>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {clipUrl && (
                <a
                  href={clipUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-fill px-4 text-subhead font-medium text-label transition-colors hover:bg-fill-strong focus-visible:outline-tint"
                >
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                  观看歌切
                </a>
              )}
              {latest && (
                <Link
                  to="/sessions/$sessionId"
                  params={{ sessionId: latest.session_id }}
                  search={{ at: absoluteStart(latest.live_start_ms, latest.start_ms) }}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-fill px-4 text-subhead font-medium text-label transition-colors hover:bg-fill-strong focus-visible:outline-tint"
                >
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                  跳到最近一次
                </Link>
              )}
              <ChromeButton onClick={onClose}>关闭</ChromeButton>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function OccurrenceRow({ occurrence }: { occurrence: SongbookOccurrence }) {
  const at = absoluteStart(occurrence.live_start_ms, occurrence.start_ms)
  return (
    <li>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: occurrence.session_id }}
        search={{ at }}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 py-2.5 transition-colors hover:bg-row-hover focus-visible:outline-tint"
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
