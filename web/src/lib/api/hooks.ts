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
import { useMemo } from "react"
import {
  ApiError,
  EVENTS_PAGE_LIMIT,
  fetchEventPage,
  fetchOnline,
  fetchRoomChanges,
  fetchSessionDetail,
  fetchSessionList,
} from "./client"
import type { Category, EventPage, OnlineSample, RoomChange, SessionDetail, SessionSummary } from "./schemas"

/** 场次列表里有未结束场次时的轮询间隔。 */
export const SESSION_LIST_POLL_MS = 15_000

export const sessionKeys = {
  list: (params: { streamer?: string; date?: string }) =>
    ["sessions", "list", params.streamer?.trim() || null, params.date || null] as const,
  detail: (sessionId: string) => ["sessions", sessionId] as const,
  events: (sessionId: string, category: Category | undefined) =>
    ["sessions", sessionId, "events", category ?? "all"] as const,
  online: (sessionId: string) => ["sessions", sessionId, "online"] as const,
  roomChanges: (sessionId: string) => ["sessions", sessionId, "room-changes"] as const,
}

type Cursor = string | null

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

/** useSessionList 的筛选条件（不含 limit，条数由 hook 决定）。 */
export interface SessionListFilter {
  streamer?: string
  date?: string
}

export function useSessionList(params: SessionListFilter): UseQueryResult<SessionSummary[], ApiError> {
  return useQuery<SessionSummary[], ApiError>({
    queryKey: sessionKeys.list(params),
    queryFn: ({ signal }) => fetchSessionList(params, signal),
    // 切换筛选时先留着上一份列表（此时 isPlaceholderData 为 true），由页面画局部加载指示，避免整页闪白
    placeholderData: keepPreviousData,
    // 只有录到一半的场次才会变，全部结束后就不再轮询
    refetchInterval: (query) =>
      query.state.data?.some((session) => !session.ended) ? SESSION_LIST_POLL_MS : false,
    retry,
  })
}

export function useSessionDetail(
  sessionId: string,
  options: { refetchInterval?: number | false } = {},
): UseQueryResult<SessionDetail, ApiError> {
  return useQuery<SessionDetail, ApiError>({
    queryKey: sessionKeys.detail(sessionId),
    queryFn: ({ signal }) => fetchSessionDetail(sessionId, signal),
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
  refetch: () => void
}

export function useSessionEvents(
  sessionId: string,
  options: { category?: Category; refetchInterval?: number | false } = {},
): SessionEventsResult {
  const { category } = options
  const query = useInfiniteQuery<
    EventPage,
    ApiError,
    InfiniteData<EventPage, Cursor>,
    QueryKey,
    Cursor
  >({
    // 栏目不同就是另一份数据，必须进缓存键
    queryKey: sessionKeys.events(sessionId, category),
    queryFn: ({ pageParam, signal }) =>
      fetchEventPage(sessionId, { category, after: pageParam, limit: EVENTS_PAGE_LIMIT }, signal),
    initialPageParam: null,
    // 后端只在「本页取满」时才给 next，所以总数刚好是页大小整数倍时会多请求出一页空的，摊平后没有影响
    getNextPageParam: (lastPage) => lastPage.next ?? undefined,
    refetchInterval: options.refetchInterval,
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
    fetchNextPage: () => void query.fetchNextPage(),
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
