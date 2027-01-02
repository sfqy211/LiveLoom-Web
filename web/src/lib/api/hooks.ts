/**
 * 归档接口的 hooks。页面只跟这些 hook 打交道，不直接调请求函数。
 *
 * 缓存键是分层的：["sessions", id, …] 既是前缀又是完整键，
 * 所以 client.invalidateQueries({ queryKey: sessionKeys.detail(id) }) 会连带刷新这一场的全部数据。
 */
import type { DanmakuMessage } from "@danmaku-kit/ui/types"
import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
  type UseQueryResult,
} from "@tanstack/react-query"
import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query"
import { useMemo } from "react"
import {
  defaultClient,
  adminLogin,
  adminLogout,
  ApiError,
  EVENTS_PAGE_LIMIT,
  createLibrarySong,
  createRepertoireSong,
  deleteLibrarySong,
  deleteRepertoireSong,
  fetchAdminRepertoire,
  fetchEventPage,
  fetchLibrarySongs,
  fetchOnline,
  fetchOverview,
  ping,
  fetchRoomChanges,
  fetchSessionDetail,
  fetchSongbookCalendar,
  fetchSongbookOccurrences,
  fetchSongbookReviews,
  fetchSongbookSessionSongs,
  fetchSongbookSong,
  fetchSongbookSongs,
  fetchSongbookStats,
  fetchStreamerRepertoire,
  importRepertoire,
  lookupLyrics,
  patchLibrarySong,
  patchRepertoireSong,
  rescanSongbook,
  syncRepertoire,
  updateRepertoireSettings,
  updateSongMatch,
  fetchAdminSession,
  fetchAdminSessionList,
  fetchSessionList,
  fetchStreamerList,
  fetchStreamerProfile,
  fetchStreamerTaxonomy,
  restoreSession,
  setStreamerProfile,
  withdrawSession,
  type AdminSessionListParams,
  type EventPageParams,
  type EventSearch,
  type LibrarySongInput,
  type LibrarySongListParams,
  type LibrarySongPatch,
  type LookupInput,
  type LoginInput,
  type RepertoireAdminListParams,
  type RepertoireImportInput,
  type RepertoireListParams,
  type RepertoireSettingsInput,
  type RepertoireSongInput,
  type RepertoireSongPatch,
  type ReviewListParams,
  type SessionPage,
  type StreamerListParams,
  type StreamerProfileParams,
} from "./client"
import type {
  MatchAction,
  RepertoireAdminListResponse,
  RepertoireAdminSong,
  RepertoireImportResult,
  RepertoireListResponse,
  RepertoireSettingsResponse,
  RepertoireSyncResult,
  RescanScope,
  SongSort,
} from "./schemas"
import type {
  AdminSession,
  Analyses,
  Subtitles,
  OverviewRange,
  AdminSessionListResponse,
  EventPage,
  LibrarySongAdmin,
  LibrarySongListResponse,
  LookupResponse,
  MatchResult,
  OnlineSample,
  Overview,
  RescanResult,
  ReviewItem,
  ReviewListResponse,
  RoomChange,
  SessionDetail,
  SongbookCalendarResponse,
  SongbookOccurrencesResponse,
  SongbookListResponse,
  SongbookSessionSongsResponse,
  SongbookSongDetail,
  SongbookSongSummary,
  SongbookOccurrence,
  SongbookStats,
  StreamerProfileResponse,
  StreamerSummary,
  StreamerTaxonomy,
} from "./schemas"

/** 场次列表里有未结束场次时的轮询间隔。 */
export const SESSION_LIST_POLL_MS = 15_000

export const overviewKeys = {
  all: ["overview"] as const,
  range: (range: string) => ["overview", range] as const,
  status: ["status"] as const,
}

export const streamerKeys = {
  list: (params: { q?: string; org?: string; division?: string; scope?: string }) =>
    [
      "streamers",
      "list",
      params.q?.trim() || null,
      params.org?.trim() || null,
      params.division?.trim() || null,
      params.scope || null,
    ] as const,
  taxonomy: ["streamers", "taxonomy"] as const,
  profile: (uid: string, days: number) => ["streamers", uid, "profile", days] as const,
}

export const sessionKeys = {
  list: (params: {
    streamer?: string
    uid?: string
    date?: string
    from?: string
    to?: string
    offset?: number
  }) =>
    [
      "sessions",
      "list",
      params.streamer?.trim() || null,
      params.uid?.trim() || null,
      params.date || null,
      params.from || null,
      params.to || null,
      params.offset ?? 0,
    ] as const,
  detail: (sessionId: string) => ["sessions", sessionId] as const,
  events: (sessionId: string, params: EventPageParams) =>
    ["sessions", sessionId, "events", params] as const,
  online: (sessionId: string) => ["sessions", sessionId, "online"] as const,
  subtitles: (sessionId: string) => ["sessions", sessionId, "subtitles"] as const,
  analyses: (sessionId: string) => ["sessions", sessionId, "analyses"] as const,
  roomChanges: (sessionId: string) => ["sessions", sessionId, "room-changes"] as const,
}

/**
 * 歌单与日程的缓存键。
 *
 * 按主播查的那部分挂在 `["streamers", uid, "songbook", …]` 之下：`useSetStreamerProfile` 和撤回场次
 * 都是按 `["streamers"]` 前缀失效的，主播资料一变，歌单和日历会一起刷新。
 * 某一场的歌曲清单挂在 `["sessions", id, …]` 之下，和这一场的详情共用前缀。
 */
export const songbookKeys = {
  songs: (uid: string, params: { q?: string; sort: SongSort }) =>
    ["streamers", uid, "songbook", "songs", params.q?.trim() || null, params.sort] as const,
  /** 单曲摘要与「在哪些场唱过」：不带 streamerUid 时维持原键，带时按主播隔离缓存。 */
  song: (librarySongId: string, streamerUid?: string) =>
    streamerUid
      ? (["songbook", "songs", librarySongId, streamerUid] as const)
      : (["songbook", "songs", librarySongId] as const),
  occurrences: (librarySongId: string, streamerUid?: string) =>
    streamerUid
      ? (["songbook", "songs", librarySongId, "occurrences", streamerUid] as const)
      : (["songbook", "songs", librarySongId, "occurrences"] as const),
  calendar: (uid: string, month: string) => ["streamers", uid, "songbook", "calendar", month] as const,
  sessionSongs: (sessionId: string) => ["sessions", sessionId, "songbook-songs"] as const,
}

/** 主播「会唱歌单」缓存键。 */
export const repertoireKeys = {
  public: (uid: string) => ["streamers", uid, "repertoire"] as const,
  admin: (uid: string, params?: RepertoireAdminListParams) =>
    ["admin", "repertoire", uid, params?.q?.trim() || null, params?.source ?? null, params?.includeHidden ?? false] as const,
  adminPrefix: (uid?: string) => (uid ? (["admin", "repertoire", uid] as const) : (["admin", "repertoire"] as const)),
}

/** 管理端曲库与演唱识别的缓存键。都在 `["admin", …]` 之下，换账号时随管理端一起清掉。 */
export const songbookAdminKeys = {
  stats: ["admin", "songbook", "stats"] as const,
  library: (params: { q?: string; includeDisabled?: boolean }) =>
    ["admin", "songbook", "songs", params.q?.trim() || null, params.includeDisabled ?? false] as const,
  reviews: (params: { status: string; streamerUid?: string; q?: string }) =>
    [
      "admin",
      "songbook",
      "reviews",
      params.status,
      params.streamerUid?.trim() || null,
      params.q?.trim() || null,
    ] as const,
}

type Cursor = { before: string } | { after: string } | null

/**
 * 404 / 422 是永久性错误，重试只会让错误提示晚到。其余错误沿用应用默认的「重试一次」。
 * 如果 main.tsx 里改了全局重试次数，这里要跟着改。
 */
function retry(failureCount: number, error: ApiError): boolean {
  if (error.kind === "missing" || error.kind === "invalid") return false
  return failureCount < 1
}

/** 游标分页在轮询重取时页与页之间不该重叠；仍按 id 去重兜底，重复的行会让虚拟列表的 key 撞车。 */
function flattenPages(data: InfiniteData<EventPage, Cursor> | undefined): DanmakuMessage[] {
  if (!data) return []
  const seen = new Set<string>()
  const events: DanmakuMessage[] = []
  for (const page of data.pages) {
    for (const event of page.events) {
      if (seen.has(event.id)) continue
      seen.add(event.id)
      events.push(event)
    }
  }
  return events
}

/** 场次列表的筛选条件（不含 limit，条数由 hook 决定）。 */
export interface SessionListFilter {
  streamer?: string
  /** 精确主播 UID。主播名录里锁定某一位时用。 */
  uid?: string
  date?: string
  /** 开播日期下界（含当天），北京时间。 */
  from?: string
  /** 开播日期上界（含当天），北京时间。 */
  to?: string
}

/** 场次分页每页条数。默认值也用于「要不要显示翻页」的判断。 */
export const SESSION_PAGE_SIZE = 30

/**
 * 场次分页。返回值里带 total，页面据此判断要不要显示「上一页 / 下一页」。
 * 切页时保留上一页的数据（isPlaceholderData 为 true），列表不会闪成骨架。
 */
export function useSessionPage(
  params: SessionListFilter & { offset?: number; limit?: number; enabled?: boolean },
): UseQueryResult<SessionPage, ApiError> {
  return useQuery<SessionPage, ApiError>({
    queryKey: sessionKeys.list(params),
    queryFn: ({ signal }) => fetchSessionList(params, signal),
    enabled: params.enabled ?? true,
    placeholderData: keepPreviousData,
    // 只有录到一半的场次才会变，全部结束后就不再轮询
    refetchInterval: (query) =>
      query.state.data?.sessions.some((session) => !session.ended) ? SESSION_LIST_POLL_MS : false,
    retry,
  })
}

/**
 * 主播详情：累计数字 + 每日活跃度。点阵覆盖的天数进缓存键——
 * 换范围就是另一份数据，不能拿旧的点阵顶上。
 */
export function useStreamerProfile(
  uid: string,
  params: StreamerProfileParams = {},
): UseQueryResult<StreamerProfileResponse, ApiError> {
  const days = params.days ?? 365
  return useQuery<StreamerProfileResponse, ApiError>({
    queryKey: streamerKeys.profile(uid, days),
    queryFn: ({ signal }) => fetchStreamerProfile(uid, { days }, signal),
    placeholderData: keepPreviousData,
    // 有场次在录的时候活跃度还在涨
    refetchInterval: (query) =>
      query.state.data?.streamer.live ? OVERVIEW_POLL_MS : false,
    retry,
  })
}

/**
 * 首页的全量统计。轮询比列表慢一档：这些是累计数字，不需要每 15 秒刷一次；
 * 但只要有场次在录，事件数和热度曲线就会一直变，所以仍然要刷新。
 */
export const OVERVIEW_POLL_MS = 30_000

export function useOverview(range: OverviewRange = "24h"): UseQueryResult<Overview, ApiError> {
  return useQuery<Overview, ApiError>({
    queryKey: overviewKeys.range(range),
    // 保留在途的小响应，让 StrictMode 重挂载和快速切回同一跨度复用它。
    queryFn: () => fetchOverview({ range }),
    // 切换跨度时先留着上一张图，避免整块闪成骨架
    placeholderData: keepPreviousData,
    // 当前无人开播时也需要发现新场次。
    refetchInterval: OVERVIEW_POLL_MS,
    retry,
  })
}

/** 名录里出现过的社团与分区，筛选器用。 */
export function useStreamerTaxonomy(): UseQueryResult<StreamerTaxonomy, ApiError> {
  return useQuery<StreamerTaxonomy, ApiError>({
    queryKey: streamerKeys.taxonomy,
    queryFn: ({ signal }) => fetchStreamerTaxonomy(signal),
    retry,
  })
}

/**
 * 写一位主播的归属。成功后同时刷新名录、分类汇总和这位的详情——
 * 换了社团之后这三处都会变，只刷一个会让界面自相矛盾。
 */
export function useSetStreamerProfile(): UseMutationResult<
  void,
  ApiError,
  { uid: string; org: string | null; division: string | null; avatarUrl?: string | null }
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ uid, org, division, avatarUrl }) =>
      setStreamerProfile(uid, { org, division, avatarUrl }),
    onSuccess: () => {
      // 归属会出现在名录、分类汇总、详情页和点阵的天数变体里：
      // 按前缀失效整个 ["streamers"]，不要只清某一天的缓存键。
      void queryClient.invalidateQueries({ queryKey: ["streamers"] })
      void queryClient.invalidateQueries({ queryKey: ["admin", "streamers"] })
    },
  })
}

export function useStreamerList(
  params: StreamerListParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<StreamerSummary[], ApiError> {
  return useQuery<StreamerSummary[], ApiError>({
    queryKey: params.admin ? ["admin", ...streamerKeys.list(params)] : streamerKeys.list(params),
    queryFn: ({ signal }) => fetchStreamerList(params, signal),
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    // 有人在播时轮询：开播/下播要能及时反映到卡片上（30 秒偏慢，用 15 秒）。
    // 一个人都没在播就不轮询——纯归档数据不会自己变。
    refetchInterval: (query) =>
      query.state.data?.some((streamer) => streamer.live) ? SESSION_LIST_POLL_MS : false,
    retry,
  })
}

export function useSessionDetail(
  sessionId: string,
  options: { refetchInterval?: number | false; search?: EventSearch; enabled?: boolean } = {},
): UseQueryResult<SessionDetail, ApiError> {
  return useQuery<SessionDetail, ApiError>({
    queryKey: options.search ? [...sessionKeys.detail(sessionId), "heat", options.search] : sessionKeys.detail(sessionId),
    queryFn: ({ signal }) => fetchSessionDetail(sessionId, signal, options.search),
    enabled: options.enabled,
    refetchInterval: options.refetchInterval,
    retry,
  })
}

export interface SessionEventsResult {
  /** 升序、摊平、已去重。轮询重取后对象引用会全部更新，列表请按 id 做 key。 */
  events: DanmakuMessage[]
  /** 第一页返回的 total，即当前栏目的事件总数。 */
  total: number | undefined
  isPending: boolean
  isError: boolean
  error: ApiError | null
  isFetchingNextPage: boolean
  hasNextPage: boolean
  fetchNextPage: () => void
  fetchPreviousPage: () => void
  hasPreviousPage: boolean
  isFetchingPreviousPage: boolean
  isFetchPreviousPageError: boolean
  refetch: () => void
}

export function useSessionEvents(
  sessionId: string,
  options: Omit<EventPageParams, "after" | "before" | "limit"> & { refetchInterval?: number | false } = {},
): SessionEventsResult {
  const { refetchInterval, atMs, ...filters } = options
  const query = useInfiniteQuery<
    EventPage,
    ApiError,
    InfiniteData<EventPage, Cursor>,
    QueryKey,
    Cursor
  >({
    // 栏目不同就是另一份数据，必须进缓存键
    queryKey: sessionKeys.events(sessionId, { ...filters, atMs }),
    queryFn: ({ pageParam, signal }) =>
      fetchEventPage(sessionId, { ...filters, ...(pageParam ?? { atMs }), limit: EVENTS_PAGE_LIMIT }, signal),
    initialPageParam: null,
    // 后端只在「本页取满」时才给 next，所以总数刚好是页大小整数倍时会多请求出一页空的，摊平后没有影响
    getNextPageParam: (page) => page.next ? { after: page.next } : undefined,
    getPreviousPageParam: (page) => page.previous ? { before: page.previous } : undefined,
    refetchInterval,
    retry,
  })

  const events = useMemo(() => flattenPages(query.data), [query.data])

  return {
    events,
    total: query.data?.pages[0]?.total,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage({ cancelRefetch: false }),
    fetchPreviousPage: () => void query.fetchPreviousPage({ cancelRefetch: false }),
    hasPreviousPage: query.hasPreviousPage,
    isFetchingPreviousPage: query.isFetchingPreviousPage,
    isFetchPreviousPageError: query.isFetchPreviousPageError,
    refetch: () => void query.refetch(),
  }
}

export function useSessionOnline(
  sessionId: string,
  options: { refetchInterval?: number | false } = {},
): UseQueryResult<OnlineSample[], ApiError> {
  return useQuery<OnlineSample[], ApiError>({
    queryKey: sessionKeys.online(sessionId),
    queryFn: ({ signal }) => fetchOnline(sessionId, signal),
    refetchInterval: options.refetchInterval,
    retry,
  })
}

export function useSessionSubtitles(sessionId: string, refetchInterval: number | false) {
  return useQuery<Subtitles, ApiError>({
    queryKey: sessionKeys.subtitles(sessionId),
    queryFn: ({ signal }) => defaultClient.fetchSubtitles(sessionId, signal),
    refetchInterval,
    retry,
  })
}

export function useSessionAnalyses(sessionId: string, refetchInterval: number | false) {
  return useQuery<Analyses, ApiError>({
    queryKey: sessionKeys.analyses(sessionId),
    queryFn: ({ signal }) => defaultClient.fetchAnalyses(sessionId, signal),
    refetchInterval,
    retry,
  })
}

export function useSessionRoomChanges(
  sessionId: string,
  options: { refetchInterval?: number | false } = {},
): UseQueryResult<RoomChange[], ApiError> {
  return useQuery<RoomChange[], ApiError>({
    queryKey: sessionKeys.roomChanges(sessionId),
    queryFn: ({ signal }) => fetchRoomChanges(sessionId, signal),
    refetchInterval: options.refetchInterval,
    retry,
  })
}

/**
 * 管理端。
 *
 * 会话在 HttpOnly cookie 里，前端读不到也不需要读：`useAdminSession` 问服务端
 * 「我现在是不是管理员」，页面据此决定渲染登录表单还是管理面板。
 * 所有管理 mutation 成功后都失效 `["admin", ...]` 前缀，让列表与自检同步刷新。
 */
export const adminKeys = {
  session: ["admin", "session"] as const,
  sessions: (params: AdminSessionListParams) =>
    [
      "admin",
      "sessions",
      params.streamer?.trim() || null,
      params.uid?.trim() || null,
      params.date || null,
      params.from || null,
      params.to || null,
      params.offset ?? 0,
    ] as const,
}

export function useAdminSession(): UseQueryResult<AdminSession, ApiError> {
  const queryClient = useQueryClient()
  return useQuery<AdminSession, ApiError>({
    queryKey: adminKeys.session,
    queryFn: async ({ signal }) => {
      const session = await fetchAdminSession(signal)
      const previous = queryClient.getQueryData<AdminSession>(adminKeys.session)
      // 其他标签页切换账号或权限时，清除上一个账号的设备和提交记录。
      if (previous?.authenticated && (!session.authenticated ||
          previous.account.id !== session.account.id || previous.account.role !== session.account.role)) {
        queryClient.removeQueries({ queryKey: ["admin"], predicate: (query) => query.queryKey[1] !== "session" })
      }
      return session
    },
    refetchOnWindowFocus: true,
    refetchInterval: (query) => query.state.data?.authenticated ? 60_000 : false,
    // 会话状态是「当前这一下」的事实，不做缓存复用：登录/登出都会让它瞬间变化，
    // 用 staleTime 省掉的那一次请求，换来的是「刚登录还是未登录」这种自相矛盾的界面。
    staleTime: 0,
    retry: false,
  })
}

export function useAdminLogin(): UseMutationResult<AdminSession, ApiError, LoginInput> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: adminLogin,
    gcTime: 0,
    onSuccess: (session) => {
      queryClient.removeQueries({ queryKey: ["admin"], type: "inactive" })
      queryClient.setQueryData(adminKeys.session, session)
    },
  })
}

export function useAdminLogout(): UseMutationResult<void, ApiError, void> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => adminLogout(),
    onSuccess: () => {
      queryClient.setQueryData(adminKeys.session, { authenticated: false })
      queryClient.removeQueries({ queryKey: ["admin"], predicate: (query) => query.queryKey[1] !== "session" })
    },
  })
}

export function useAdminSessionList(
  params: AdminSessionListParams,
): UseQueryResult<AdminSessionListResponse, ApiError> {
  return useQuery<AdminSessionListResponse, ApiError>({
    queryKey: adminKeys.sessions(params),
    queryFn: ({ signal }) => fetchAdminSessionList(params, signal),
    retry,
  })
}

/** 撤回 / 恢复共用一套失效逻辑：改完刷新管理端场次与公开列表。 */
function useSessionVisibilityMutation(
  mutationFn: (sessionId: string) => Promise<void>,
): UseMutationResult<void, ApiError, string> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "sessions"] })
      // 公开侧的数字也要跟着变（首页曲线、主播名录与详情）
      void queryClient.invalidateQueries({ queryKey: ["sessions"] })
      void queryClient.invalidateQueries({ queryKey: overviewKeys.all })
      void queryClient.invalidateQueries({ queryKey: ["streamers"] })
      void queryClient.invalidateQueries({ queryKey: ["admin", "streamers"] })
    },
  })
}

export function useWithdrawSession(): UseMutationResult<void, ApiError, string> {
  return useSessionVisibilityMutation(withdrawSession)
}

export function useRestoreSession(): UseMutationResult<void, ApiError, string> {
  return useSessionVisibilityMutation(restoreSession)
}

/** 顶栏显示浏览器测得的 HTTP 往返毫秒数。 */
export function useSiteStatus(): UseQueryResult<number, ApiError> {
  return useQuery<number, ApiError>({
    queryKey: overviewKeys.status,
    queryFn: () => ping(),
    refetchInterval: 30_000,
    retry: false,
  })
}

/* ---- 歌单 / 日程 ---- */

/** 游标分页的一页：`next_cursor` 为 null 表示到底。 */
interface CursorPage<T> {
  items: T[]
  next_cursor: string | null
}

/** 歌单、复核这类「加载更多」列表的返回值。 */
export interface CursorResult<T, P extends CursorPage<T> = CursorPage<T>> {
  /** 已加载的条目，按先后顺序摊平、去重。 */
  items: T[]
  /** 已加载的各页原文；只用第一页的附加字段（比如总数）时从这里取。 */
  pages: P[]
  isPending: boolean
  isError: boolean
  error: ApiError | null
  /** 条件变了但新数据还没回来：列表里还是上一份数据。 */
  isPlaceholderData: boolean
  isFetchingNextPage: boolean
  hasNextPage: boolean
  fetchNextPage: () => void
  refetch: () => void
}

/**
 * 游标分页的基础实现。首页不带 cursor，之后每页带上上一页的 `next_cursor`；
 * 后端给出 null 就没有下一页，TanStack Query 不会再发请求。
 */
function useCursorQuery<T, P extends CursorPage<T>>(
  queryKey: QueryKey,
  queryFn: (cursor: string | null, signal: AbortSignal) => Promise<P>,
  itemKey: (item: T) => string,
  keepPrevious: boolean,
  enabled = true,
): CursorResult<T, P> {
  const query = useInfiniteQuery<P, ApiError, InfiniteData<P, string | null>, QueryKey, string | null>({
    queryKey,
    queryFn: ({ pageParam, signal }) => queryFn(pageParam, signal),
    enabled,
    initialPageParam: null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    retry,
  })
  // 翻页或重取时页与页之间可能重叠，按键去重，免得列表里出现两行同一首歌
  const pages = query.data?.pages ?? EMPTY_PAGES
  const items = useMemo(() => {
    const seen = new Set<string>()
    const result: T[] = []
    for (const page of pages) {
      for (const item of page.items) {
        if (seen.has(itemKey(item))) continue
        seen.add(itemKey(item))
        result.push(item)
      }
    }
    return result
  }, [pages, itemKey])
  return {
    items,
    pages,
    isPending: query.isPending,
    isError: query.isError,
    error: query.error,
    isPlaceholderData: query.isPlaceholderData,
    isFetchingNextPage: query.isFetchingNextPage,
    hasNextPage: query.hasNextPage,
    fetchNextPage: () => void query.fetchNextPage({ cancelRefetch: false }),
    refetch: () => void query.refetch(),
  }
}

const EMPTY_PAGES: never[] = []

/** 某位主播唱过的歌。`total` 是第一页带回的总首数，不受分页影响。 */
export function useSongbookSongs(
  uid: string,
  params: { q?: string; sort: SongSort },
): CursorResult<SongbookSongSummary, SongbookListResponse> & { total: number | undefined } {
  const result = useCursorQuery<SongbookSongSummary, SongbookListResponse>(
    songbookKeys.songs(uid, params),
    (cursor, signal) => fetchSongbookSongs({ streamerUid: uid, q: params.q, sort: params.sort, cursor }, signal),
    libraryKey,
    // 换排序、改关键词时先留着上一份列表，不要闪一下骨架
    true,
  )
  const first: SongbookListResponse | undefined = result.pages[0]
  return { ...result, total: first?.total }
}

const libraryKey = (song: { library_song_id: string }) => song.library_song_id

/** 单曲摘要。`enabled` 由页面决定：没有选中歌曲时不发请求。 */
export function useSongbookSong(
  librarySongId: string,
  options: { enabled?: boolean; streamerUid?: string } = {},
): UseQueryResult<SongbookSongDetail, ApiError> {
  const streamerUid = options.streamerUid?.trim() || undefined
  return useQuery<SongbookSongDetail, ApiError>({
    queryKey: songbookKeys.song(librarySongId, streamerUid),
    queryFn: ({ signal }) => fetchSongbookSong(librarySongId, streamerUid ? { streamerUid } : undefined, signal),
    enabled: options.enabled ?? true,
    retry,
  })
}

/** 这首歌在哪些场唱过：按直播时间降序，游标分页。 */
export function useSongbookOccurrences(
  librarySongId: string,
  options: { enabled?: boolean; streamerUid?: string } = {},
): CursorResult<SongbookOccurrence, SongbookOccurrencesResponse> {
  const enabled = options.enabled ?? true
  const streamerUid = options.streamerUid?.trim() || undefined
  return useCursorQuery<SongbookOccurrence, SongbookOccurrencesResponse>(
    songbookKeys.occurrences(librarySongId, streamerUid),
    (cursor, signal) => fetchSongbookOccurrences(librarySongId, { cursor, streamerUid }, signal),
    occurrenceKey,
    false,
    enabled,
  )
}

/* ---- 主播「会唱歌单」 ---- */

export function useStreamerRepertoire(
  uid: string,
  params?: RepertoireListParams,
  options: { enabled?: boolean } = {},
): UseQueryResult<RepertoireListResponse, ApiError> {
  return useQuery<RepertoireListResponse, ApiError>({
    queryKey: params ? [...repertoireKeys.public(uid), params] : repertoireKeys.public(uid),
    queryFn: ({ signal }) => fetchStreamerRepertoire(uid, params, signal),
    enabled: options.enabled ?? true,
    placeholderData: keepPreviousData,
    retry,
  })
}

export function useAdminRepertoire(
  uid: string | undefined,
  params: RepertoireAdminListParams = {},
): UseQueryResult<RepertoireAdminListResponse, ApiError> {
  return useQuery<RepertoireAdminListResponse, ApiError>({
    queryKey: repertoireKeys.admin(uid ?? "", params),
    queryFn: ({ signal }) => fetchAdminRepertoire(uid!, params, signal),
    enabled: Boolean(uid),
    placeholderData: keepPreviousData,
    retry,
  })
}

function invalidateRepertoire(queryClient: QueryClient, uid: string) {
  void queryClient.invalidateQueries({ queryKey: repertoireKeys.public(uid) })
  void queryClient.invalidateQueries({ queryKey: repertoireKeys.adminPrefix(uid) })
}

export function useCreateRepertoireSong(uid: string): UseMutationResult<RepertoireAdminSong, ApiError, RepertoireSongInput> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input) => createRepertoireSong(uid, input),
    onSuccess: () => invalidateRepertoire(queryClient, uid),
  })
}

export function usePatchRepertoireSong(uid: string): UseMutationResult<
  RepertoireAdminSong,
  ApiError,
  { id: string; patch: RepertoireSongPatch }
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }) => patchRepertoireSong(uid, id, patch),
    onSuccess: () => invalidateRepertoire(queryClient, uid),
  })
}

export function useDeleteRepertoireSong(uid: string): UseMutationResult<
  void,
  ApiError,
  { id: string; hard?: boolean }
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, hard }) => deleteRepertoireSong(uid, id, { hard }),
    onSuccess: () => invalidateRepertoire(queryClient, uid),
  })
}

export function useImportRepertoire(uid: string): UseMutationResult<
  RepertoireImportResult,
  ApiError,
  RepertoireImportInput
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input) => importRepertoire(uid, input),
    onSuccess: () => invalidateRepertoire(queryClient, uid),
  })
}

export function useSyncRepertoire(uid: string): UseMutationResult<
  RepertoireSyncResult,
  ApiError,
  { restoreHidden?: boolean } | undefined
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (options) => syncRepertoire(uid, options),
    onSuccess: () => invalidateRepertoire(queryClient, uid),
  })
}

export function useUpdateRepertoireSettings(uid: string): UseMutationResult<
  RepertoireSettingsResponse,
  ApiError,
  RepertoireSettingsInput
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input) => updateRepertoireSettings(uid, input),
    onSuccess: () => invalidateRepertoire(queryClient, uid),
  })
}

function occurrenceKey(item: SongbookOccurrence): string {
  return `${item.session_id}:${item.start_ms}`
}

/** 某位主播某个月的日程。`month` 是北京时间 YYYY-MM。 */
export function useSongbookCalendar(uid: string, month: string): UseQueryResult<SongbookCalendarResponse, ApiError> {
  return useQuery<SongbookCalendarResponse, ApiError>({
    queryKey: songbookKeys.calendar(uid, month),
    queryFn: ({ signal }) => fetchSongbookCalendar(month, { streamerUid: uid }, signal),
    placeholderData: keepPreviousData,
    retry,
  })
}

/** 某一场的演唱清单（含识别结果）。 */
export function useSongbookSessionSongs(sessionId: string): UseQueryResult<SongbookSessionSongsResponse, ApiError> {
  return useQuery<SongbookSessionSongsResponse, ApiError>({
    queryKey: songbookKeys.sessionSongs(sessionId),
    queryFn: ({ signal }) => fetchSongbookSessionSongs(sessionId, signal),
    retry,
  })
}

/* ---- 曲库与演唱识别（管理端） ---- */

/** 曲库与复核的统计。曲库与复核两个面板共用同一份缓存。 */
export function useSongbookStats(): UseQueryResult<SongbookStats, ApiError> {
  return useQuery<SongbookStats, ApiError>({
    queryKey: songbookAdminKeys.stats,
    queryFn: ({ signal }) => fetchSongbookStats(signal),
    retry,
  })
}

export function useLibrarySongs(params: LibrarySongListParams): CursorResult<LibrarySongAdmin, LibrarySongListResponse> {
  return useCursorQuery<LibrarySongAdmin, LibrarySongListResponse>(
    songbookAdminKeys.library(params),
    (cursor, signal) => fetchLibrarySongs({ ...params, cursor }, signal),
    libraryKey,
    true,
  )
}

/** 复核队列。`status` 默认 review（待确认）。 */
export function useSongbookReviews(params: ReviewListParams): CursorResult<ReviewItem, ReviewListResponse> {
  const status = params.status ?? "review"
  return useCursorQuery<ReviewItem, ReviewListResponse>(
    songbookAdminKeys.reviews({ status, streamerUid: params.streamerUid, q: params.q }),
    (cursor, signal) => fetchSongbookReviews({ ...params, status, cursor }, signal),
    reviewKey,
    true,
  )
}

const reviewKey = (item: { song_id: string }) => item.song_id

/** 在线歌词源搜索候选。结果不进缓存：每次搜索都是一次新的请求。 */
export function useLookupLyrics(): UseMutationResult<LookupResponse, ApiError, LookupInput> {
  return useMutation({ mutationFn: lookupLyrics, gcTime: 0 })
}

/**
 * 曲库改动、复核操作之后要刷新的缓存：管理端的曲库与复核列表、统计，
 * 公开侧的歌单与日历，以及场次详情里的识别结果。
 */
function invalidateSongbook(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ["admin", "songbook"] })
  void queryClient.invalidateQueries({ queryKey: ["admin", "repertoire"] })
  void queryClient.invalidateQueries({ queryKey: ["songbook"] })
  void queryClient.invalidateQueries({ queryKey: ["sessions"] })
  void queryClient.invalidateQueries({
    predicate: (query) =>
      query.queryKey[0] === "streamers" && (query.queryKey[2] === "songbook" || query.queryKey[2] === "repertoire"),
  })
}

export function useCreateLibrarySong(): UseMutationResult<LibrarySongAdmin, ApiError, LibrarySongInput> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createLibrarySong,
    onSuccess: () => invalidateSongbook(queryClient),
  })
}

export function usePatchLibrarySong(): UseMutationResult<
  LibrarySongAdmin,
  ApiError,
  { librarySongId: string; patch: LibrarySongPatch }
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ librarySongId, patch }) => patchLibrarySong(librarySongId, patch),
    onSuccess: () => invalidateSongbook(queryClient),
  })
}

export function useDeleteLibrarySong(): UseMutationResult<void, ApiError, string> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteLibrarySong,
    onSuccess: (_result, librarySongId) => {
      queryClient.removeQueries({ queryKey: songbookKeys.song(librarySongId) })
      invalidateSongbook(queryClient)
    },
  })
}

/** 复核：确认、纠正、驳回、重置共用一个接口，只是 body 不同。 */
export function useSongMatch(): UseMutationResult<
  MatchResult,
  ApiError,
  { songId: string; action: MatchAction }
> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ songId, action }) => updateSongMatch(songId, action),
    onSuccess: () => invalidateSongbook(queryClient),
  })
}

/** 重新识别：按场次、主播或全站重扫。 */
export function useSongbookRescan(): UseMutationResult<RescanResult, ApiError, RescanScope> {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: rescanSongbook,
    onSuccess: () => invalidateSongbook(queryClient),
  })
}
