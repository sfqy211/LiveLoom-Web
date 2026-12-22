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
  fetchEventPage,
  fetchOnline,
  fetchOverview,
  ping,
  fetchRoomChanges,
  fetchSessionDetail,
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
  type LoginInput,
  type SessionPage,
  type StreamerListParams,
  type StreamerProfileParams,
} from "./client"
import type {
  AdminSession,
  Analyses,
  Subtitles,
  OverviewRange,
  AdminSessionListResponse,
  EventPage,
  OnlineSample,
  Overview,
  RoomChange,
  SessionDetail,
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
