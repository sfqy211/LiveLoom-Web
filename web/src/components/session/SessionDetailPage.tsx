import {
  ApiError,
  useSessionDetail,
  useSessionEvents,
  useSessionRoomChanges,
  type SessionDetail,
  type EventSearch,
} from "@/lib/api"
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from "react"
import {
  BackButton,
  ChromeButton,
  MaterialCard,
  PageContainer,
  SegmentedControl,
  StateView,
  StatusBadge,
  TopBar,
} from "@/components/glass"
import { Link } from "@tanstack/react-router"
import { ArrowUpRight, ChevronRight, RotateCcw } from "lucide-react"
import { formatDuration, formatTime } from "@/lib/format"
import { recordRecentStreamer } from "@/lib/recent-visits"
import { cn } from "@/lib/utils"
import { SessionFilters } from "./SessionFilters"
import { SessionHeat, type TimeRange } from "./SessionHeat"
import { RoomChangesCard } from "./RoomChangesCard"
import { SessionCover, SessionHeader } from "./SessionHeader"
import { SessionNotFound } from "./SessionNotFound"
import { FilteredStats, SessionStats } from "./SessionStats"
import {
  CATEGORY_FILTERS,
  categoryFilterLabel,
  hasInteractionStats,
  describeSessionError,
  describeSessionTimes,
  sessionPageTitle,
  toSearchCategory,
  type CategoryFilter,
  type SessionErrorCopy,
} from "./session-format"
import { ReadingTimeline } from "./ReadingTimeline"
import { SessionTranscript } from "./SessionTranscript"
import { TimelineSection } from "./TimelineSection"
import { describeSong, songName } from "./song-copy"

/** 进行中的场次还在录，各块数据按这个间隔刷新。 */
const LIVE_POLL_MS = 15_000

/** 加载骨架的行数：和真实内容的高度相近，加载完才不跳版。 */
const HEADER_SKELETON_ROWS = 4
const TIMELINE_SKELETON_ROWS = 12

/** 理论上不会用到：查询报错时一定带着 error。兜底成可重试的普通错误。 */
const UNKNOWN_ERROR = new ApiError("http", "归档服务返回了未知错误")

export interface SessionDetailPageProps {
  /** 已经通过 parseSessionId 校验的场次 ID。 */
  sessionId: string
  category: CategoryFilter
  onCategoryChange: (next: CategoryFilter) => void
  /**
   * 深链要定位的时刻（Unix 毫秒，`?at=`）。只在挂载时生效一次：
   * 之后换分类、从头查看都不会再回到这一点，URL 上的值也不跟着阅读位置变。
   */
  at?: number
}

function LoadingPage({ topBar }: { topBar: ReactNode }) {
  return (
    <>
      {topBar}
      <PageContainer>
        {/* 骨架阶段也保留这一页唯一的 h1：读屏软件在加载完成前就能知道当前在哪一页 */}
        <h1 className="sr-only">直播归档</h1>
        <StateView state="loading" rows={HEADER_SKELETON_ROWS} />
        <StateView state="loading" rows={TIMELINE_SKELETON_ROWS} className="mt-6" />
      </PageContainer>
    </>
  )
}

function ErrorPage({ topBar, copy, onRetry }: { topBar: ReactNode; copy: SessionErrorCopy; onRetry: () => void }) {
  return (
    <>
      {topBar}
      <PageContainer>
        <StateView
          state="error"
          headingLevel={1}
          title={copy.title}
          description={
            <>
              {copy.description}
              <span className="mt-2 block text-footnote text-label-tertiary">{copy.detail}</span>
            </>
          }
          action={
            <ChromeButton variant="filled" onClick={onRetry}>
              重试
            </ChromeButton>
          }
        />
      </PageContainer>
    </>
  )
}

interface SessionContentProps {
  sessionId: string
  session: SessionDetail
  category: CategoryFilter
  onCategoryChange: (next: CategoryFilter) => void
}

function CategoryTabs({ counts, category, onCategoryChange, compact }: Pick<SessionContentProps, "category" | "onCategoryChange"> & {
  counts?: SessionDetail
  compact?: boolean
}) {
  return (
    <SegmentedControl<CategoryFilter>
      options={CATEGORY_FILTERS.map((option) => ({
        value: option.value,
        label: categoryFilterLabel(option.value, counts),
      }))}
      value={category}
      onChange={onCategoryChange}
      aria-label="事件分类"
      size={compact ? "sm" : "md"}
      className="w-full sm:w-auto session-categories"
    />
  )
}

function SessionExtras({ session }: { session: SessionDetail }) {
  const interval = session.ended ? false : LIVE_POLL_MS
  const roomChanges = useSessionRoomChanges(session.session_id, { refetchInterval: interval })
  return (
    <>
      <RoomChangesCard
        changes={roomChanges.data}
        isPending={roomChanges.isPending}
        error={roomChanges.error}
        onRetry={() => void roomChanges.refetch()}
      />
      {!session.recognition_version && <SessionTranscript session={session} interval={interval} />}
    </>
  )
}

function StageBackdrop({ coverUrl, ambient = false }: { coverUrl?: string | null; ambient?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (!coverUrl || failed) return null
  return (
    <>
      {ambient ? (
        <div className="immersive-stage__ambient" aria-hidden="true">
          <img
            src={coverUrl}
            alt=""
            referrerPolicy="no-referrer"
            decoding="async"
            onError={() => setFailed(true)}
          />
        </div>
      ) : null}
      <div className="immersive-stage__backdrop" aria-hidden="true">
        <img
          src={coverUrl}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </div>
    </>
  )
}

function SessionOverview({ session }: { session: SessionDetail }) {
  return (
    <div className="flex flex-col gap-3">
      <SessionStats session={session} />
      <SessionExtras session={session} />
    </div>
  )
}

// 时间选区与分钟桶对齐，统计和分类数量始终覆盖完整结果。
function selectionSummary(session: SessionDetail, range?: TimeRange): SessionDetail {
  if (!session.heat) return session
  const heat = range
    ? session.heat.filter((point) => point.first_ms >= range.fromMs && point.first_ms < range.toMs)
    : session.heat
  const counts = { chat: 0, gift: 0, activity: 0 }
  for (const point of heat) counts[point.category] += point.count
  return { ...session, heat, event_counts: counts, event_count: counts.chat + counts.gift + counts.activity }
}

function SessionReader({
  session, sessionId, category, onCategoryChange, embedded = false, at: initialAtMs,
}: SessionContentProps & { embedded?: boolean; at?: number }) {
  const [search, setSearch] = useState<EventSearch>({})
  const [searchInput, setSearchInput] = useState("")
  const [range, setRange] = useState<TimeRange>()
  const [sourceSongs, setSourceSongs] = useState<SessionDetail["songs"]>()
  // 深链带来的起点直接进初始状态：挂载即定位一次，之后只跟随用户的操作
  const [position, setPosition] = useState<{ atMs?: number; revision: number; category: CategoryFilter }>({
    atMs: initialAtMs, revision: 0, category,
  })
  // 阅读游标只驱动图表。atMs 专供显式跳转，改变它会重建分页查询。
  const [cursor, setCursor] = useState<{ time: number; revision: number; category: CategoryFilter }>()
  const atMs = position.category === category ? position.atMs : undefined
  const searching = Boolean(search.author || search.q)
  const filtered = searching || Boolean(range)
  const refetchInterval = session.ended ? false : LIVE_POLL_MS
  const results = useSessionDetail(sessionId, { search, enabled: searching, refetchInterval })
  const scope = searching ? results.data : session
  const summary = filtered && scope ? selectionSummary(scope, range) : scope
  // 输入过程中保留图表的位置，避免等待新结果时搜索框上下跳动。
  const trackSession = scope ?? session
  const track = useMemo(() => sourceSongs ? { ...trackSession, songs: sourceSongs } : trackSession,
    [trackSession, sourceSongs])
  const events = useSessionEvents(sessionId, {
    category: toSearchCategory(category),
    ...search,
    ...range,
    atMs,
    refetchInterval,
  })
  const readingMs = cursor?.revision === position.revision && cursor.category === category ? cursor.time : atMs
  const framed = embedded || Boolean(session.heat?.length)
  const seek = (time?: number) => setPosition((prev) => ({ atMs: time, category, revision: prev.revision + 1 }))
  const changeSearch = (next: EventSearch) => {
    setSearch(next)
    seek()
  }
  const changeRange = (next?: TimeRange) => {
    setRange(next)
    seek()
  }
  const times = describeSessionTimes(session)
  const useCard = !embedded && framed
  const Wrapper = useCard ? MaterialCard : "div"
  const wrapperClass = embedded
    ? "flex min-w-0 flex-col gap-3 border-0 bg-transparent p-0"
    : "mt-3 flex min-w-0 flex-col gap-3"
  const tabCounts = hasInteractionStats(session) ? undefined : summary
  const tabs = <CategoryTabs compact={embedded} counts={embedded ? undefined : tabCounts} category={category} onCategoryChange={onCategoryChange} />

  const linked = session.recognition_version && (session.subtitle_batches || session.songs?.length || session.analysis_reports)
  const Reader = linked ? ReadingTimeline : TimelineSection

  function renderToolbar(actions?: ReactNode) {
    return (
      <div className="session-track sticky z-20 -mx-1 flex flex-col gap-2.5 border-b border-separator bg-background/90! px-2 py-2.5 backdrop-blur-md">
        <SessionHeat
          key={category}
          session={track}
          category={category}
          atMs={readingMs}
          range={range}
          interval={refetchInterval}
          onSeek={time => {
            if (range && (time < range.fromMs || time >= range.toMs)) setRange(undefined)
            seek(time)
          }}
          onRange={changeRange}
        />
        <SessionFilters
          value={searchInput}
          onChange={setSearchInput}
          search={search}
          range={range}
          onSearch={changeSearch}
          onClearTime={() => changeRange()}
          categoryTabs={embedded ? tabs : undefined}
          actions={actions}
        />
        {atMs !== undefined && (
          <div className="flex items-center gap-2 text-caption tabular-nums text-label-secondary">
            <span role="status">定位起点 {formatTime(atMs, true)}</span>
            <ChromeButton size="sm" icon={<RotateCcw />} onClick={() => seek()}>从头查看</ChromeButton>
          </div>
        )}
      </div>
    )
  }

  const panel = (
    <Wrapper className={wrapperClass}>
      {embedded && (
        <>
          <div className="@container border-b border-separator pb-3">
            <div className="session-preview-header" role="group" aria-label="场次信息与统计">
              <div className="flex min-w-0 items-center gap-2.5">
                <SessionCover key={session.session_id + session.cover_url} session={session} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-title-3 font-semibold text-label" title={session.title}>
                      {session.title.trim() || "未填写标题的直播"}
                    </h2>
                    {!session.ended && <StatusBadge ended={false} />}
                    <Link
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-secondary/50 px-2 py-0.5 text-caption font-medium text-label-secondary transition-colors hover:border-tint/40 hover:text-tint"
                      aria-label="场次详情"
                      title="打开独立场次详情页"
                      to="/sessions/$sessionId"
                      params={{ sessionId }}
                      search={{ category: toSearchCategory(category) }}
                    >
                      <span>场次详情</span>
                      <ArrowUpRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                  <p className="mt-1 flex flex-wrap gap-x-1.5 text-caption tabular-nums text-label-secondary">
                    <span>{times.range}</span>
                    <span className="whitespace-nowrap">· {formatDuration(times.durationMs)}</span>
                  </p>
                </div>
              </div>
              <SessionStats session={session} embedded />
            </div>
          </div>
          <SessionExtras session={session} />
        </>
      )}
      {filtered && !search.q && summary && <FilteredStats session={summary} />}
      {searching && results.isError && (
        <p role="alert" className="text-footnote text-danger">热度和统计加载失败
          <ChromeButton size="sm" onClick={() => void results.refetch()}>重新加载统计</ChromeButton>
        </p>
      )}
      {!linked && renderToolbar()}
      {!linked && session.songs && session.songs.length > 0 && (
        <details className="text-subhead">
          <summary className="cursor-pointer py-1 font-medium">演唱片段 · {session.songs.length} 段</summary>
          <ol aria-label="演唱时间轴" className="mt-2 grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2">
            {session.songs.map((song, index) => {
              const songLabel = describeSong(song)
              return (
                <li key={index}>
                  <button
                    type="button"
                    className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2 py-2 text-left tabular-nums transition-colors hover:bg-row-hover"
                    title={songName(song) + "，定位到开唱时的弹幕"}
                    onClick={() => { setRange(undefined); seek(song.start_ms) }}
                  >
                    <span className="flex w-full flex-wrap items-center gap-x-2">
                      <span className="text-tint">{formatTime(song.start_ms, true)} – {formatTime(song.end_ms, true)}</span>
                      <span className="text-caption text-label-secondary">{formatDuration(song.end_ms - song.start_ms)}</span>
                      {songLabel.type && <span className="text-caption text-label-secondary">{songLabel.type}</span>}
                      {songLabel.review && <span className="text-caption text-label-secondary">待确认</span>}
                    </span>
                    <span className="w-full text-label">
                      {songLabel.title}
                      {songLabel.artist && <span className="text-label-secondary"> · {songLabel.artist}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </details>
      )}
      <Reader
        key={linked ? sessionId : [category, position.revision].join("-")}
        renderToolbar={renderToolbar}
        session={session}
        interval={refetchInterval}
        onReadingTime={time => setCursor({ time, revision: position.revision, category })}
        search={search}
        onSongSource={setSourceSongs}
        range={range}
        revision={position.revision}
        seek={(time: number) => { setRange(undefined); seek(time) }}
        contained={embedded}
        framed={framed}
        atMs={atMs}
        filtered={filtered}
        onAuthor={author => {
          setSearchInput(author)
          changeSearch({ author })
        }}
        hasPreviousPage={events.hasPreviousPage}
        isFetchingPreviousPage={events.isFetchingPreviousPage}
        isFetchPreviousPageError={events.isFetchPreviousPageError}
        fetchPreviousPage={events.fetchPreviousPage}
        category={category}
        events={events.events}
        total={events.total}
        isPending={events.isPending}
        isError={events.isError}
        error={events.error}
        isFetchingNextPage={events.isFetchingNextPage}
        hasNextPage={events.hasNextPage}
        fetchNextPage={events.fetchNextPage}
        refetch={events.refetch}
        onViewAll={() => onCategoryChange("all")}
      />
    </Wrapper>
  )
  if (embedded) return panel
  return (
    <>
      <TopBar leading={<BackButton />} controls={tabs} />
      <section
        className={cn(
          "immersive-stage immersive-stage--session",
          session.cover_url && "immersive-stage--has-cover",
        )}
      >
        <StageBackdrop key={session.session_id + (session.cover_url ?? "")} coverUrl={session.cover_url} ambient />
        <div className="immersive-stage__veil" aria-hidden="true" />
        <div className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 sm:py-8">
          <div className="w-full sm:max-w-[52%] lg:max-w-[48%]">
            <SessionHeader session={session} />
          </div>
        </div>
      </section>
      <PageContainer className="pt-2 sm:pt-4">
        {linked ? (
          <details className="group/overview">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 py-1 text-subhead font-medium text-label-secondary transition-colors hover:text-label [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-4 text-label-tertiary transition-transform duration-150 group-open/overview:rotate-90" aria-hidden="true" />
              场次概览与统计
            </summary>
            <div className="mt-2">
              <SessionOverview session={session} />
            </div>
          </details>
        ) : <SessionOverview session={session} />}
        {panel}
      </PageContainer>
    </>
  )
}

export function SessionPreview(props: SessionDetailPageProps) {
  const query = useLiveDetail(props.sessionId)
  if (query.isPending) return <StateView state="loading" rows={10} />
  if (!query.data || query.error?.kind === "missing") {
    const copy = describeSessionError(query.error ?? UNKNOWN_ERROR)
    return (
      <StateView
        state="error"
        title={copy.title}
        description={copy.description}
        action={copy.canRetry && <ChromeButton onClick={() => void query.refetch()}>重试</ChromeButton>}
      />
    )
  }
  return <SessionReader {...props} session={query.data} embedded />
}
function useLiveDetail(sessionId: string) {
  const session = useSessionDetail(sessionId)
  const data = session.data
  const live = data?.ended === false
  const { refetch: refetchSession } = session

  // 进行中的场次，「记录至」、观看、点赞和各栏目计数都还在涨，摘要自己也要刷新。
  // 数据层的轮询间隔只收常量，而要不要轮询取决于这场是否已结束——那正是它自己的数据，
  // 所以在这里按需定时刷新。
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => void refetchSession(), LIVE_POLL_MS)
    return () => window.clearInterval(timer)
  }, [live, refetchSession])

  return session
}

/**
 * 场次详情页。外壳（壁纸、main、页脚）由 __root.tsx 提供，这里只有顶栏和内容。
 *
 * 五种状态：
 * - 加载：头部和时间线各一块骨架；
 * - 找不到：整页换成 SessionNotFound（那一页只有它，标题是 h1）；
 * - 错误：按错误的种类给说法，能重试的给「重试」；
 * - 正常：头部、数据条、在线人数、分区变更、时间线；
 * - 边界（超长标题、缺失的可选字段、进行中的场次、空的分类）由各区块自己处理。
 *
 * 深链 `?at=`：数据回来后阅读器带着起点挂载，事件分页直接请求 `at_ms`，时间线滚到那一刻。
 */
export function SessionDetailPage({ sessionId, category, onCategoryChange, at }: SessionDetailPageProps): ReactElement {
  const session = useLiveDetail(sessionId)
  const data = session.data

  // 路由的 head() 拿不到查询数据，只能给兜底标题；场次回来之后再换成真正的标题。
  const title = data ? sessionPageTitle(data) : null
  useEffect(() => {
    if (title) document.title = title
  }, [title])

  const visitedUid = data?.streamer_uid
  useEffect(() => {
    if (visitedUid) recordRecentStreamer(visitedUid)
  }, [visitedUid])

  const topBar = <TopBar leading={<BackButton />} />

  if (session.isPending) return <LoadingPage topBar={topBar} />

  if (session.isError) {
    const copy = describeSessionError(session.error ?? UNKNOWN_ERROR)
    // 找不到（不存在、已撤回）和参数无效：重试多少次都一样。页面开着的时候被撤回也走这里。
    if (!copy.canRetry) return <SessionNotFound />
    // 已经有数据、只是后台刷新失败：保留内容，不打断正在读的人
    if (!data) return <ErrorPage topBar={topBar} copy={copy} onRetry={() => void session.refetch()} />
  }

  // 不是加载中、也没报错却没有数据，按理不会发生；兜底成「找不到」，好过白屏
  if (!data) return <SessionNotFound />

  return (
    <SessionReader
      key={`${sessionId}:${at ?? ""}`}
      sessionId={sessionId}
      session={data}
      category={category}
      onCategoryChange={onCategoryChange}
      at={at}
    />
  )
}
