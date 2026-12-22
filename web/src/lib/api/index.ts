/**
 * 归档接口的数据层。页面从这里导入 schema、类型、请求函数与 hooks。
 *
 * - schemas.ts   响应结构与推导出的类型
 * - client.ts    请求函数与错误映射（ApiError）
 * - search.ts    路由 search / 路径参数的校验
 * - hooks.ts     TanStack Query 封装
 */
export {
  ADMIN_PAGE_SIZE,
  ApiError,
  createApiClient,
  EVENTS_PAGE_LIMIT,
  fetchEventPage,
  fetchOnline,
  fetchRoomChanges,
  fetchSessionDetail,
  fetchSessionList,
  SESSION_LIST_LIMIT,
} from "./client"
export {
  SESSION_PAGE_SIZE,
  useAdminLogin,
  useAdminLogout,
  useAdminSession,
  useAdminSessionList,
  useOverview,
  useRestoreSession,
  useSiteStatus,
  useWithdrawSession,
  useSessionDetail,
  useSessionEvents,
  useSessionOnline,
  useSessionSubtitles,
  useSessionAnalyses,
  useSessionPage,
  useSessionRoomChanges,
  useSetStreamerProfile,
  useStreamerList,
  useStreamerProfile,
  useStreamerTaxonomy,
} from "./hooks"
export {
  parseSessionId,
  parseStreamerUid,
  sessionSearchSchema,
  streamerDetailSearchSchema,
  streamersSearchSchema,
} from "./search"
export type {
  EventSearch,
} from "./client"
export type {
  StreamerDetailSearch,
  StreamersSearch,
} from "./search"
export {
  danmakuMessageSchema,
  eventPageSchema,
  onlineSamplesResponseSchema,
  OVERVIEW_RANGES,
  overviewRangeSchema,
  roomChangesResponseSchema,
  sessionDetailSchema,
  sessionListResponseSchema,
} from "./schemas"
export type {
  AdminSessionSummary,
  Category,
  OnlineSample,
  Overview,
  OverviewBucket,
  OverviewRange,
  RoomChange,
  SessionDetail,
  SessionSummary,
  StreamerDay,
  StreamerProfileResponse,
  StreamerSummary,
  StreamerTaxonomy,
} from "./schemas"
