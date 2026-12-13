/**
 * 归档接口的数据层。页面从这里导入 schema、类型、请求函数与 hooks。
 *
 * - schemas.ts   响应结构与推导出的类型
 * - client.ts    请求函数与错误映射（ApiError）
 * - search.ts    路由 search / 路径参数的校验
 * - hooks.ts     TanStack Query 封装
 */
export {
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
export type { ApiClient, ApiClientOptions, ApiErrorKind, EventPageParams, SessionListParams } from "./client"
export {
  SESSION_LIST_POLL_MS,
  sessionKeys,
  useSessionDetail,
  useSessionEvents,
  useSessionList,
  useSessionOnline,
  useSessionRoomChanges,
} from "./hooks"
export type { SessionEventsResult, SessionListFilter } from "./hooks"
export {
  directorySearchSchema,
  parseSessionId,
  sessionSearchSchema,
} from "./search"
export type { DirectorySearch, SessionSearch } from "./search"
export {
  categorySchema,
  danmakuMessageSchema,
  eventCountsSchema,
  eventPageSchema,
  onlineSampleSchema,
  onlineSamplesResponseSchema,
  roomChangeSchema,
  roomChangesResponseSchema,
  sessionDetailSchema,
  sessionListResponseSchema,
  sessionSummarySchema,
  uuidSchema,
} from "./schemas"
export type {
  Category,
  EventPage,
  OnlineSample,
  RoomChange,
  SessionDetail,
  SessionSummary,
} from "./schemas"
