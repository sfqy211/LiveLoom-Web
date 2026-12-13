/**
 * 归档接口的请求函数与错误映射。
 *
 * 全部是纯函数：不持有状态，取消靠调用方传入的 AbortSignal。错误在这里一次性归类成 ApiError，
 * 组件和 hook 只需要区分 kind；请求被调用方中止时原样抛出，不包装成错误态。
 */
import {
  eventPageSchema,
  onlineSamplesResponseSchema,
  roomChangesResponseSchema,
  sessionDetailSchema,
  sessionListResponseSchema,
  type Category,
  type EventPage,
  type OnlineSample,
  type RoomChange,
  type SessionDetail,
  type SessionSummary,
} from "./schemas"
import type { z } from "zod"

export type ApiErrorKind = "missing" | "invalid" | "http" | "network" | "parse"

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  /** 产生这个错误时的 HTTP 状态码；没有拿到响应（网络错误、超时）时为 0。 */
  readonly status: number

  constructor(kind: ApiErrorKind, message: string, status = 0, options?: ErrorOptions) {
    super(message, options)
    this.name = "ApiError"
    this.kind = kind
    this.status = status
  }
}

/** 场次列表单次返回的上限。后端没有游标也没有总数，拿到这么多就意味着可能还有更早的。 */
export const SESSION_LIST_LIMIT = 200
/** 事件分页每页条数。后端单页上限 2000，200 条足够滚动加载又不至于一次解析太久。 */
export const EVENTS_PAGE_LIMIT = 200
const DEFAULT_TIMEOUT_MS = 15_000

export interface SessionListParams {
  /** 主播名子串（不区分大小写）或精确 UID。 */
  streamer?: string
  /** 开播日期 YYYY-MM-DD（北京时间）。 */
  date?: string
  limit?: number
}

export interface EventPageParams {
  category?: Category
  /** 上一页返回的 next 游标。 */
  after?: string | null
  limit?: number
}

export interface ApiClientOptions {
  /**
   * 请求前缀。默认空串，即同源相对路径 /api/v1/...——
   * 开发与预览服务器都配了代理，测试里可以指向别处。
   */
  baseUrl?: string
  timeoutMs?: number
}

export interface ApiClient {
  fetchSessionList(params: SessionListParams, signal?: AbortSignal): Promise<SessionSummary[]>
  fetchSessionDetail(sessionId: string, signal?: AbortSignal): Promise<SessionDetail>
  fetchEventPage(sessionId: string, params: EventPageParams, signal?: AbortSignal): Promise<EventPage>
  fetchOnline(sessionId: string, signal?: AbortSignal): Promise<OnlineSample[]>
  fetchRoomChanges(sessionId: string, signal?: AbortSignal): Promise<RoomChange[]>
}

type QueryParams = Record<string, string | number | undefined>

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
}

function buildUrl(baseUrl: string, path: string, query: QueryParams): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const text = search.toString()
  return `${baseUrl}${path}${text ? `?${text}` : ""}`
}

/** 后端会把 limit 夹到 1..上限；在客户端先夹一遍，免得为一个越界值白白多发一次请求。 */
function clampLimit(limit: number | undefined, fallback: number, max: number): number {
  if (limit === undefined || !Number.isFinite(limit)) return fallback
  return Math.min(Math.max(Math.trunc(limit), 1), max)
}

/** 从错误体里取可读的原因：后端的 {"error":"..."} 或 axum 的纯文本；nginx 的 HTML 错误页不往外露。 */
function readErrorDetail(body: string, contentType: string): string | undefined {
  if (contentType.includes("json")) {
    try {
      const value: unknown = JSON.parse(body)
      if (typeof value === "object" && value !== null && "error" in value && typeof value.error === "string") {
        return value.error
      }
    } catch {
      // 错误体本身坏了也无妨，状态码已经足够说明问题
    }
    return undefined
  }
  if (contentType.startsWith("text/plain")) return body.trim().slice(0, 200) || undefined
  return undefined
}

function toHttpError(status: number, contentType: string, body: string): ApiError {
  const detail = readErrorDetail(body, contentType)
  const suffix = detail ? `：${detail}` : ""
  if (status === 404 || status === 410) {
    return new ApiError("missing", `场次不存在或已被撤回（HTTP ${status}）${suffix}`, status)
  }
  if (status === 400 || status === 422) {
    return new ApiError("invalid", `请求参数无效（HTTP ${status}）${suffix}`, status)
  }
  return new ApiError("http", `归档服务返回了 HTTP ${status}${suffix}`, status)
}

/** 只有 fetch 自身失败（断网、DNS、CORS、超时）会走到这里；响应到手之后的错误已经是 ApiError。 */
function toRequestFailure(error: unknown, timedOut: boolean, signal: AbortSignal | undefined): unknown {
  if (timedOut) return new ApiError("network", "请求超时：归档服务没有在限定时间内响应", 0, { cause: error })
  // 调用方取消不是错误态，把原始原因交回去。调用方 abort 时可以带自定义 reason，
  // 那个值的 name 不一定是 AbortError，所以以 signal 的状态为准。
  if (signal?.aborted || isAbortError(error)) return error
  return new ApiError("network", "无法连接归档服务，请检查网络后重试", 0, { cause: error })
}

function describeIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join(".") || "(根)"} ${issue.message}`)
    .join("；")
}

function parseBody<T>(status: number, body: string, schema: z.ZodType<T>): T {
  let json: unknown
  try {
    json = JSON.parse(body)
  } catch (cause) {
    throw new ApiError("parse", `归档服务返回了无法解析的响应（HTTP ${status}）`, status, { cause })
  }
  const result = schema.safeParse(json)
  if (!result.success) {
    throw new ApiError(
      "parse",
      `归档服务返回了结构不符的数据（HTTP ${status}）：${describeIssues(result.error)}`,
      status,
      { cause: result.error },
    )
  }
  return result.data
}

export function createApiClient(options: ApiClientOptions = {}): ApiClient {
  const baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "")
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    query: QueryParams | undefined,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    // 调用方的 signal 和超时合成一个：谁先触发就取消请求，再靠 timedOut 区分原因
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const forwardAbort = () => controller.abort(signal?.reason)
    signal?.addEventListener("abort", forwardAbort)
    if (signal?.aborted) forwardAbort()

    try {
      let response: Response
      let body: string
      try {
        response = await fetch(buildUrl(baseUrl, path, query ?? {}), { signal: controller.signal })
        body = await response.text()
      } catch (error) {
        throw toRequestFailure(error, timedOut, signal)
      }
      if (!response.ok) {
        throw toHttpError(response.status, response.headers.get("content-type") ?? "", body)
      }
      return parseBody(response.status, body, schema)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", forwardAbort)
    }
  }

  // 场次 ID 已经被 parseSessionId 校验过是 UUID，编码只是不让它成为路径里的变量
  const sessionPath = (sessionId: string) => `/api/v1/sessions/${encodeURIComponent(sessionId)}`

  return {
    fetchSessionList(params, signal) {
      return request(
        "/api/v1/sessions",
        sessionListResponseSchema,
        {
          // 后端把空白的主播名当作「不筛选」，这里提前对齐，URL 和缓存键都更干净
          streamer: params.streamer?.trim() || undefined,
          date: params.date || undefined,
          limit: clampLimit(params.limit, SESSION_LIST_LIMIT, SESSION_LIST_LIMIT),
        },
        signal,
      ).then((response) => response.sessions)
    },

    fetchSessionDetail(sessionId, signal) {
      return request(sessionPath(sessionId), sessionDetailSchema, undefined, signal)
    },

    fetchEventPage(sessionId, params, signal) {
      return request(
        `${sessionPath(sessionId)}/events`,
        eventPageSchema,
        {
          category: params.category,
          after: params.after ?? undefined,
          limit: clampLimit(params.limit, EVENTS_PAGE_LIMIT, 2000),
        },
        signal,
      )
    },

    fetchOnline(sessionId, signal) {
      return request(`${sessionPath(sessionId)}/online`, onlineSamplesResponseSchema, undefined, signal).then(
        (response) => response.samples,
      )
    },

    fetchRoomChanges(sessionId, signal) {
      return request(`${sessionPath(sessionId)}/room-changes`, roomChangesResponseSchema, undefined, signal).then(
        (response) => response.changes,
      )
    },
  }
}

const defaultClient = createApiClient()

export const fetchSessionList = defaultClient.fetchSessionList
export const fetchSessionDetail = defaultClient.fetchSessionDetail
export const fetchEventPage = defaultClient.fetchEventPage
export const fetchOnline = defaultClient.fetchOnline
export const fetchRoomChanges = defaultClient.fetchRoomChanges
