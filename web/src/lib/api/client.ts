/**
 * 归档接口的请求函数与错误映射。
 *
 * 全部是纯函数：不持有状态，取消靠调用方传入的 AbortSignal。错误在这里一次性归类成 ApiError，
 * 组件和 hook 只需要区分 kind；请求被调用方中止时原样抛出，不包装成错误态。
 */
import {
  accountSchema,
  accountListSchema,
  invitationSchema,
  deviceListSchema,
  defaultRoomsSchema,
  announcementListSchema,
  type Announcement,
  type AnnouncementContent,
  sourcesSchema,
  type Sources,
  subtitlesSchema,
  analysesSchema,
  type DefaultRoom,
  type Subtitles,
  type Analyses,
  deviceCredentialSchema,
  submissionsSchema,
  submissionDetailSchema,
  auditSchema,
  type Account,
  adminSessionListResponseSchema,
  statusSchema,
  adminSessionSchema,
  eventPageSchema,
  onlineSamplesResponseSchema,
  overviewSchema,
  roomChangesResponseSchema,
  sessionDetailSchema,
  sessionListResponseSchema,
  streamerListResponseSchema,
  streamerProfileResponseSchema,
  streamerTaxonomySchema,
  librarySongAdminSchema,
  librarySongListResponseSchema,
  lookupResponseSchema,
  matchResultSchema,
  repertoireAdminListResponseSchema,
  repertoireAdminSongSchema,
  repertoireImportResultSchema,
  repertoireListResponseSchema,
  repertoireSettingsResponseSchema,
  repertoireSyncResultSchema,
  rescanResultSchema,
  reviewListResponseSchema,
  songbookCalendarResponseSchema,
  songbookListResponseSchema,
  songbookOccurrencesResponseSchema,
  songbookSessionSongsResponseSchema,
  songbookSongDetailSchema,
  songbookStatsSchema,
  type AdminSession,
  type AdminSessionListResponse,
  type OverviewRange,
  type SiteStatus,
  type Category,
  type EventPage,
  type LibrarySongAdmin,
  type LibrarySongListResponse,
  type LibrarySource,
  type LookupProvider,
  type LookupResponse,
  type MatchAction,
  type MatchResult,
  type OnlineSample,
  type Overview,
  type RepertoireAdminListResponse,
  type RepertoireAdminSong,
  type RepertoireDisplayMode,
  type RepertoireImportResult,
  type RepertoireListResponse,
  type RepertoireSettingsResponse,
  type RepertoireSort,
  type RepertoireSource,
  type RepertoireSyncResult,
  type RescanResult,
  type RescanScope,
  type ReviewListResponse,
  type ReviewStatus,
  type RoomChange,
  type SessionDetail,
  type SessionSummary,
  type SongSort,
  type SongbookCalendarResponse,
  type SongbookListResponse,
  type SongbookOccurrencesResponse,
  type SongbookSessionSongsResponse,
  type SongbookSongDetail,
  type SongbookStats,
  type StreamerProfileResponse,
  type StreamerSummary,
  type StreamerTaxonomy,
} from "./schemas"
import { z } from "zod"

export type ApiErrorKind = "missing" | "invalid" | "http" | "network" | "parse"

export class ApiError extends Error {
  readonly kind: ApiErrorKind
  /** 产生这个错误时的 HTTP 状态码；没有拿到响应（网络错误、超时）时为 0。 */
  readonly status: number
  /** 后端错误体里的原因（`{"error": "..."}` 的那个值）。提示文案靠它区分 409 是「重复」还是「没有候选」。 */
  readonly reason: string | undefined

  constructor(kind: ApiErrorKind, message: string, status = 0, options?: ErrorOptions & { reason?: string }) {
    super(message, options)
    this.name = "ApiError"
    this.kind = kind
    this.status = status
    this.reason = options?.reason
  }
}

/** 场次列表单次返回的上限。后端没有游标也没有总数，拿到这么多就意味着可能还有更早的。 */
export const SESSION_LIST_LIMIT = 200
/** 主播名录单次返回的上限。 */
export const STREAMER_LIST_LIMIT = 500
/** 事件分页每页条数。后端单页上限 2000，200 条足够滚动加载又不至于一次解析太久。 */
export const EVENTS_PAGE_LIMIT = 200
/** 管理端场次列表每页条数。管理操作是低频的，一屏多看几条更实用。 */
export const ADMIN_PAGE_SIZE = 50
/** 歌单列表每页条数。后端单页上限 100，默认 30。 */
export const SONGBOOK_PAGE_SIZE = 30
const SONGBOOK_PAGE_LIMIT = 100
const DEFAULT_TIMEOUT_MS = 15_000

export interface SessionListParams {
  /** 主播名子串（不区分大小写）或精确 UID。 */
  streamer?: string
  /** 精确主播 UID：只取这一位的场次，不会连带匹配名字里含这串数字的主播。 */
  uid?: string
  /** 开播日期 YYYY-MM-DD（北京时间）。 */
  date?: string
  /** 开播日期下界（含当天），北京时间。 */
  from?: string
  /** 开播日期上界（含当天），北京时间。 */
  to?: string
  /** 跳过前多少条，用于分页。 */
  offset?: number
  limit?: number
}

/** 场次列表的一页：sessions 是本页，total 是符合条件的总条数。 */
export interface SessionPage {
  sessions: SessionSummary[]
  total: number
}

export interface OverviewParams {
  /** 曲线跨度：24h（默认）/ 7d / 30d。 */
  range?: OverviewRange
}

export interface StreamerListParams {
  /** 管理名录包含仅有已撤回场次的主播，需要管理员会话。 */
  admin?: boolean
  /** 主播名子串、精确 UID 或精确直播间号。 */
  q?: string
  /** 只看这个社团的主播。 */
  org?: string
  /** 只看这个分区的主播。 */
  division?: string
  /** `unclassified` 只看个人势/其他社团（没有社团）的主播。 */
  scope?: "unclassified"
  limit?: number
}

/** 写入主播归属的请求体。两个字段都给 null 就是清空（回到个人势/其他社团）。 */
export interface StreamerProfileInput {
  org: string | null
  division: string | null
  /** 头像地址。undefined 表示保留原值（录制端写好的头像不动），null 表示清掉。 */
  avatarUrl?: string | null
}

/** 管理端场次列表的筛选条件。 */
export interface AdminSessionListParams {
  streamer?: string
  uid?: string
  date?: string
  from?: string
  to?: string
  offset?: number
  limit?: number
}

export interface StreamerProfileParams {
  /** 点阵要覆盖的天数，1–366，默认 365。 */
  days?: number
}

export interface EventSearch {
  q?: string
  author?: string
  keyword?: string
}

export interface EventPageParams extends EventSearch {
  category?: Category
  fromMs?: number
  toMs?: number
  atMs?: number
  before?: string
  /** 上一页返回的 next 游标。 */
  after?: string | null
  limit?: number
}

/** GET /api/v1/songbook/songs 的筛选。 */
export interface SongbookSongsParams {
  /** 精确主播 UID：只取这一位的演唱。 */
  streamerUid: string
  /** 歌名 / 歌手关键词，最长 100 字符；空白表示不筛选。 */
  q?: string
  /** 排序，默认 count（演唱最多）。 */
  sort?: SongSort
  /** 1–100，默认 30。 */
  limit?: number
  /** 上一页返回的 next_cursor。 */
  cursor?: string | null
}

/** 歌单与曲库共用的游标分页参数。 */
export interface SongbookCursorParams {
  limit?: number
  cursor?: string | null
  /** 仅查询某位主播的演唱记录；不传表示全站。 */
  streamerUid?: string
}

export interface SongbookSongDetailParams {
  /** 仅统计某位主播的演唱记录；不传表示全站。 */
  streamerUid?: string
}

export interface RepertoireListParams {
  q?: string
  tag?: string
  language?: string
  source?: RepertoireSource
  featured?: boolean
  sort?: RepertoireSort
}

export interface RepertoireAdminListParams {
  q?: string
  source?: RepertoireSource
  includeDisabled?: boolean
  includeHidden?: boolean
}

export interface RepertoireSongInput {
  title: string
  artist?: string
  language?: string
  tags?: string[]
  remark?: string
  clip_url?: string
  featured?: boolean
  library_song_id?: string | null
}

export interface RepertoireSongPatch extends Partial<RepertoireSongInput> {
  hidden?: boolean
}

export interface RepertoireImportItem {
  title: string
  artist?: string
  language?: string
  tags?: string[]
  remark?: string
  clip_url?: string
  featured?: boolean
}

export interface RepertoireImportInput {
  mode?: "merge" | "overwrite"
  items: RepertoireImportItem[]
}

export interface RepertoireSettingsInput {
  display_mode: RepertoireDisplayMode
  page_size?: number
}

export interface SongbookCalendarParams {
  /** 精确主播 UID；不传就是全站。 */
  streamerUid?: string
}

export interface LibrarySongListParams extends SongbookCursorParams {
  q?: string
  /** 是否包含已停用的条目，默认 false。 */
  includeDisabled?: boolean
}

/** POST /api/v1/admin/songbook/songs 与 PATCH 共用的字段。 */
export interface LibrarySongInput {
  title: string
  artist: string
  language?: string
  aliases?: string[]
  lyrics: string
  source?: LibrarySource
  source_key?: string
}

/**
 * PATCH /api/v1/admin/songbook/songs/{id} 的请求体：只带要改的字段。
 * 省略表示保留原值；`language` / `source_key` 给空串表示清空（后端把 null 当作「没给」）。
 */
export interface LibrarySongPatch extends Partial<LibrarySongInput> {
  disabled?: boolean
}

export interface LookupInput {
  provider: LookupProvider
  title: string
  artist?: string
}

/** GET /api/v1/admin/songbook/reviews 的筛选。 */
export interface ReviewListParams extends SongbookCursorParams {
  /** 默认 review（待确认）。 */
  status?: ReviewStatus
  streamerUid?: string
  q?: string
}

export interface ApiClientOptions {
  /**
   * 请求前缀。默认空串，即同源相对路径 /api/v1/...——
   * 开发与预览服务器都配了代理，测试里可以指向别处。
   */
  baseUrl?: string
  timeoutMs?: number
}

export interface LoginInput {
  username: string
  password: string
  setup_key?: string
}

export interface ApiClient {
  fetchOverview(params?: OverviewParams, signal?: AbortSignal): Promise<Overview>
  ping(signal?: AbortSignal): Promise<number>
  fetchStatus(signal?: AbortSignal): Promise<SiteStatus>
  fetchStreamerList(params: StreamerListParams, signal?: AbortSignal): Promise<StreamerSummary[]>
  fetchSessionList(params: SessionListParams, signal?: AbortSignal): Promise<SessionPage>
  fetchStreamerProfile(
    uid: string,
    params?: StreamerProfileParams,
    signal?: AbortSignal,
  ): Promise<StreamerProfileResponse>
  fetchStreamerTaxonomy(signal?: AbortSignal): Promise<StreamerTaxonomy>
  setStreamerProfile(uid: string, input: StreamerProfileInput, signal?: AbortSignal): Promise<void>

  // ---- 管理端（靠 HttpOnly 会话 cookie，不需要任何前端令牌）----
  fetchAdminSession(signal?: AbortSignal): Promise<AdminSession>
  adminLogin(input: LoginInput): Promise<AdminSession>
  accounts(): Promise<z.output<typeof accountListSchema>>
  createAccount(input: LoginInput & { role: Account["role"] }): Promise<Account>
  changeRole(id: string, role: Account["role"]): Promise<void>
  changePassword(input: { current_password: string; password: string }): Promise<void>
  invite(): Promise<z.output<typeof invitationSchema>>
  announcements(signal?: AbortSignal): Promise<Announcement[]>
  adminAnnouncements(signal?: AbortSignal): Promise<Announcement[]>
  publishAnnouncement(content: AnnouncementContent): Promise<void>
  editAnnouncement(item: Announcement, content: AnnouncementContent): Promise<void>
  deleteAnnouncement(item: Announcement): Promise<void>
  defaultRooms(): Promise<z.output<typeof defaultRoomsSchema>>
  saveDefaultRoom(room: DefaultRoom): Promise<void>
  devices(): Promise<z.output<typeof deviceListSchema>>
  pairDevice(name: string): Promise<z.output<typeof deviceCredentialSchema>>
  revokeDevice(id: string): Promise<void>
  audit(): Promise<z.output<typeof auditSchema>>
  submissions(sessionId: string | undefined, offset: number): Promise<z.output<typeof submissionsSchema>>
  submissionDetail(id: string): Promise<z.output<typeof submissionDetailSchema>>
  moderate(id: string, included: boolean): Promise<void>
  adminLogout(): Promise<void>
  fetchAdminSessionList(
    params: AdminSessionListParams,
    signal?: AbortSignal,
  ): Promise<AdminSessionListResponse>
  withdrawSession(sessionId: string): Promise<void>
  restoreSession(sessionId: string): Promise<void>
  fetchSessionDetail(sessionId: string, signal?: AbortSignal, search?: EventSearch): Promise<SessionDetail>
  fetchEventPage(sessionId: string, params: EventPageParams, signal?: AbortSignal): Promise<EventPage>
  fetchOnline(sessionId: string, signal?: AbortSignal): Promise<OnlineSample[]>
  vote(sessionId: string, body: unknown): Promise<{ windows:number; reviewers:number; preferences?:number[] }>
  fetchSources(sessionId: string, signal?: AbortSignal): Promise<Sources>
  sourceAction(sessionId: string, runId: string, action: string, reason: string): Promise<unknown>
  fetchSubtitles(sessionId: string, signal?: AbortSignal, query?: QueryParams): Promise<Subtitles>
  fetchAnalyses(sessionId: string, signal?: AbortSignal, query?: QueryParams): Promise<Analyses>
  fetchRoomChanges(sessionId: string, signal?: AbortSignal): Promise<RoomChange[]>

  // ---- 歌单 / 日程（公开）----
  fetchSongbookSongs(params: SongbookSongsParams, signal?: AbortSignal): Promise<SongbookListResponse>
  fetchSongbookSong(
    librarySongId: string,
    paramsOrSignal?: SongbookSongDetailParams | AbortSignal,
    signal?: AbortSignal,
  ): Promise<SongbookSongDetail>
  fetchSongbookOccurrences(
    librarySongId: string,
    params?: SongbookCursorParams,
    signal?: AbortSignal,
  ): Promise<SongbookOccurrencesResponse>
  fetchStreamerRepertoire(
    uid: string,
    params?: RepertoireListParams,
    signal?: AbortSignal,
  ): Promise<RepertoireListResponse>
  fetchAdminRepertoire(
    uid: string,
    params?: RepertoireAdminListParams,
    signal?: AbortSignal,
  ): Promise<RepertoireAdminListResponse>
  createRepertoireSong(uid: string, input: RepertoireSongInput): Promise<RepertoireAdminSong>
  patchRepertoireSong(
    uid: string,
    id: string,
    patch: RepertoireSongPatch,
  ): Promise<RepertoireAdminSong>
  deleteRepertoireSong(uid: string, id: string, options?: { hard?: boolean }): Promise<void>
  importRepertoire(uid: string, input: RepertoireImportInput): Promise<RepertoireImportResult>
  syncRepertoire(uid: string, options?: { restoreHidden?: boolean }): Promise<RepertoireSyncResult>
  updateRepertoireSettings(
    uid: string,
    input: RepertoireSettingsInput,
  ): Promise<RepertoireSettingsResponse>
  /** `month` 是北京时间的 YYYY-MM。 */
  fetchSongbookCalendar(
    month: string,
    params?: SongbookCalendarParams,
    signal?: AbortSignal,
  ): Promise<SongbookCalendarResponse>
  fetchSongbookSessionSongs(sessionId: string, signal?: AbortSignal): Promise<SongbookSessionSongsResponse>

  // ---- 曲库与演唱识别（管理端）----
  fetchSongbookStats(signal?: AbortSignal): Promise<SongbookStats>
  fetchLibrarySongs(params: LibrarySongListParams, signal?: AbortSignal): Promise<LibrarySongListResponse>
  createLibrarySong(input: LibrarySongInput): Promise<LibrarySongAdmin>
  patchLibrarySong(librarySongId: string, patch: LibrarySongPatch): Promise<LibrarySongAdmin>
  deleteLibrarySong(librarySongId: string): Promise<void>
  lookupLyrics(input: LookupInput): Promise<LookupResponse>
  fetchSongbookReviews(params: ReviewListParams, signal?: AbortSignal): Promise<ReviewListResponse>
  updateSongMatch(songId: string, action: MatchAction): Promise<MatchResult>
  rescanSongbook(scope: RescanScope): Promise<RescanResult>
}

type QueryParams = Record<string, string | number | boolean | undefined>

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
    return new ApiError("missing", `内容不存在或已被撤回（HTTP ${status}）${suffix}`, status, { reason: detail })
  }
  if (status === 400 || status === 422) {
    return new ApiError("invalid", `请求参数无效（HTTP ${status}）${suffix}`, status, { reason: detail })
  }
  return new ApiError("http", `归档服务返回了 HTTP ${status}${suffix}`, status, { reason: detail })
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

  /**
   * 发请求并拿到响应体。读和写共用这一段：超时、取消、错误归类只写一次。
   * 调用方负责解析 body（读接口过 zod，写接口只看状态码）。
   */
  async function exchange(
    path: string,
    init: { method?: string; body?: unknown; cache?: RequestCache },
    query: QueryParams | undefined,
    signal: AbortSignal | undefined,
  ): Promise<{ status: number; body: string; contentType: string }> {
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
        response = await fetch(buildUrl(baseUrl, path, query ?? {}), {
          // 管理接口靠 HttpOnly 会话 cookie 鉴权：同源请求默认就会带上它，
          // 这里显式写 credentials 只是为了以后换成跨子域部署时不至于丢 cookie。
          credentials: "same-origin",
          method: init.method ?? "GET",
          cache: init.cache,
          // 写请求才带 body 与 JSON 头；读请求保持原来的形态
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          headers: {
            ...(init.body === undefined ? null : { "content-type": "application/json" }),
            // 管理接口才带凭据：写路径是唯一需要认证的地方
          },
          signal: controller.signal,
        })
        body = await response.text()
      } catch (error) {
        throw toRequestFailure(error, timedOut, signal)
      }
      if (!response.ok) {
        throw toHttpError(response.status, response.headers.get("content-type") ?? "", body)
      }
      return { status: response.status, body, contentType: response.headers.get("content-type") ?? "" }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", forwardAbort)
    }
  }

  /** 读接口。`init` 只用于「带 body 但返回结构化结果」的极少数情况（登录）。 */
  async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    query?: QueryParams,
    signal?: AbortSignal,
    init: { method?: string; body?: unknown; cache?: RequestCache } = {},
  ): Promise<T> {
    const { status, body } = await exchange(path, init, query, signal)
    return parseBody(status, body, schema)
  }

  /** 写接口：只要成功与否。错误照常归类，调用方拿 kind 决定怎么提示。 */
  async function writeRequest(
    path: string,
    method: "PUT" | "POST" | "PATCH" | "DELETE",
    payload: unknown,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    await exchange(path, { method, body: payload }, undefined, signal)
  }

  // 场次 ID 已经被 parseSessionId 校验过是 UUID，编码只是不让它成为路径里的变量
  const announcementPath = (item: Announcement) =>
    `/api/v1/admin/announcements/${encodeURIComponent(item.id)}?revision=${item.revision}`
  const sessionPath = (sessionId: string) => `/api/v1/sessions/${encodeURIComponent(sessionId)}`
  const songbookSongPath = (librarySongId: string) =>
    `/api/v1/songbook/songs/${encodeURIComponent(librarySongId)}`
  const librarySongPath = (librarySongId: string) =>
    `/api/v1/admin/songbook/songs/${encodeURIComponent(librarySongId)}`

  return {
    fetchOverview(params = {}, signal) {
      return request(
        "/api/v1/overview",
        overviewSchema,
        { range: params.range },
        signal,
      )
    },

    async ping(signal) {
      const path = "/api/v1/ping"
      const started = performance.now()
      const { status } = await exchange(path, { cache: "no-store" }, undefined, signal)
      if (status !== 204) throw new ApiError("http", "节点探测响应异常", status)
      // 首页渲染可能阻塞 fetch 回调，优先取浏览器记录的请求发出到首字节到达时间。
      const url = new URL(baseUrl + path, window.location.href)
      const entry = performance.getEntriesByName?.(url.href, "resource").at(-1) as
        | PerformanceResourceTiming
        | undefined
      if (
        entry &&
        entry.startTime >= started &&
        entry.requestStart > 0 &&
        entry.responseStart >= entry.requestStart
      ) {
        return Math.round(entry.responseStart - entry.requestStart)
      }
      return Math.round(performance.now() - started)
    },

    fetchStatus(signal) {
      return request("/api/v1/status", statusSchema, undefined, signal)
    },

    fetchStreamerList(params, signal) {
      return request(
        params.admin ? "/api/v1/admin/streamers" : "/api/v1/streamers",
        streamerListResponseSchema,
        {
          q: params.q?.trim() || undefined,
          org: params.org?.trim() || undefined,
          division: params.division?.trim() || undefined,
          scope: params.scope,
          limit: clampLimit(params.limit, STREAMER_LIST_LIMIT, STREAMER_LIST_LIMIT),
        },
        signal,
      ).then((response) => response.streamers)
    },

    fetchSessionList(params, signal) {
      return request(
        "/api/v1/sessions",
        sessionListResponseSchema,
        {
          // 后端把空白的主播名当作「不筛选」，这里提前对齐，URL 和缓存键都更干净
          streamer: params.streamer?.trim() || undefined,
          uid: params.uid?.trim() || undefined,
          date: params.date || undefined,
          from: params.from || undefined,
          to: params.to || undefined,
          offset: params.offset && params.offset > 0 ? params.offset : undefined,
          limit: clampLimit(params.limit, SESSION_LIST_LIMIT, SESSION_LIST_LIMIT),
        },
        signal,
      )
    },

    fetchStreamerProfile(uid, params = {}, signal) {
      return request(
        `/api/v1/streamers/${encodeURIComponent(uid)}`,
        streamerProfileResponseSchema,
        { days: params.days },
        signal,
      )
    },

    fetchStreamerTaxonomy(signal) {
      return request("/api/v1/streamers/taxonomy", streamerTaxonomySchema, undefined, signal)
    },

    fetchAdminSession(signal) {
      return request("/api/v1/admin/me", adminSessionSchema, undefined, signal)
    },

    adminLogin(input) {
      const path = input.setup_key !== undefined ? "setup" : "login"
      return request(`/api/v1/admin/${path}`, adminSessionSchema, undefined, undefined, {
        method: "POST",
        body: input,
      })
    },
    accounts: () => request("/api/v1/admin/accounts", accountListSchema),
    createAccount: (body) => request("/api/v1/admin/accounts", accountSchema, undefined, undefined, { method: "POST", body }),
    changeRole: (id, role) => writeRequest(`/api/v1/admin/accounts/${id}/role`, "PUT", { role }, undefined),
    changePassword: (body) => writeRequest("/api/v1/admin/password", "PUT", body, undefined),
    invite: () => request("/api/v1/admin/invitations", invitationSchema, undefined, undefined, { method: "POST" }),
    announcements: signal => request("/api/v1/announcements", announcementListSchema, undefined, signal, { cache: "no-store" }),
    adminAnnouncements: signal => request("/api/v1/admin/announcements", announcementListSchema, undefined, signal, { cache: "no-store" }),
    publishAnnouncement: content => writeRequest("/api/v1/admin/announcements", "POST", content, undefined),
    editAnnouncement: (item, content) => writeRequest(announcementPath(item), "PUT", content, undefined),
    deleteAnnouncement: item => writeRequest(announcementPath(item), "DELETE", undefined, undefined),
    defaultRooms: () => request("/api/v1/admin/default-rooms", defaultRoomsSchema),
    saveDefaultRoom: (room) => writeRequest("/api/v1/admin/default-rooms", "PUT", room, undefined),
    devices: () => request("/api/v1/admin/devices", deviceListSchema),
    pairDevice: (name) => request("/api/v1/admin/devices", deviceCredentialSchema, undefined, undefined, {
      method: "POST", body: { name },
    }),
    revokeDevice: (id) => writeRequest(`/api/v1/admin/devices/${id}`, "DELETE", undefined, undefined),
    audit: () => request("/api/v1/admin/audit", auditSchema),
    submissions: (sessionId, offset) =>
      request("/api/v1/admin/submissions", submissionsSchema, { session_id: sessionId, offset }),
    submissionDetail: (id) => request(`/api/v1/admin/submissions/${id}`, submissionDetailSchema),
    moderate: (id, included) =>
      writeRequest(`/api/v1/admin/submissions/${id}`, "PUT", { included }, undefined),

    async adminLogout() {
      await exchange("/api/v1/admin/logout", { method: "POST" }, undefined, undefined)
    },

    fetchAdminSessionList(params, signal) {
      return request(
        "/api/v1/admin/sessions",
        adminSessionListResponseSchema,
        {
          streamer: params.streamer?.trim() || undefined,
          uid: params.uid?.trim() || undefined,
          date: params.date || undefined,
          from: params.from || undefined,
          to: params.to || undefined,
          offset: params.offset && params.offset > 0 ? params.offset : undefined,
          limit: clampLimit(params.limit, ADMIN_PAGE_SIZE, SESSION_LIST_LIMIT),
        },
        signal,
      )
    },

    withdrawSession(sessionId) {
      // DELETE 没有 body；服务端只要求「会话有效」，不要求 content-type
      return exchange(
        `/api/v1/admin/sessions/${encodeURIComponent(sessionId)}`,
        { method: "DELETE" },
        undefined,
        undefined,
      ).then(() => undefined)
    },

    restoreSession(sessionId) {
      return exchange(
        `/api/v1/admin/sessions/${encodeURIComponent(sessionId)}/restore`,
        { method: "POST" },
        undefined,
        undefined,
      ).then(() => undefined)
    },

    setStreamerProfile(uid, input, signal) {
      // 写接口走 PUT；成功时 200 带回规整后的值，这里只要「成功/失败」，
      // 返回值由调用方重新拉一次名录获得。
      // 字段名转成后端的 snake_case：前端用 camelCase，接口用 snake_case。
      // avatarUrl 没传时整个键不出现（后端保留原值），不再发 null 把录制端抓的头像抹掉。
      return writeRequest(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/profile`,
        "PUT",
        {
          org: input.org,
          division: input.division,
          ...(input.avatarUrl !== undefined ? { avatar_url: input.avatarUrl } : {}),
        },
        signal,
      )
    },

    fetchSessionDetail(sessionId, signal, search) {
      return request(sessionPath(sessionId), sessionDetailSchema, { ...search }, signal)
    },

    fetchEventPage(sessionId, params, signal) {
      return request(
        `${sessionPath(sessionId)}/events`,
        eventPageSchema,
        {
          category: params.category,
          after: params.after ?? undefined,
          from_ms: params.fromMs,
          to_ms: params.toMs,
          at_ms: params.atMs,
          q: params.q,
          author: params.author,
          keyword: params.keyword,
          before: params.before,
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

    vote(sessionId, body) {
      return request(sessionPath(sessionId) + "/votes", z.object({
        windows: z.int(), reviewers: z.int(), preferences: z.array(z.int()).optional(),
      }), undefined, undefined, { method: "PUT", body })
    },
    fetchSources(sessionId, signal) {
      return request(sessionPath(sessionId) + "/sources", sourcesSchema, undefined, signal, { cache: "no-store" })
    },
    sourceAction(sessionId, runId, action, reason) {
      return request(sessionPath(sessionId) + "/sources/" + runId, z.object({ ok: z.boolean() }),
        undefined, undefined, { method: "PUT", body: { action, reason } })
    },
    fetchSubtitles(sessionId, signal, query) {
      return request(`${sessionPath(sessionId)}/subtitles`, subtitlesSchema, query, signal, { cache: "no-store" })
    },

    fetchAnalyses(sessionId, signal, query) {
      return request(`${sessionPath(sessionId)}/analyses`, analysesSchema, query, signal, { cache: "no-store" })
    },

    fetchRoomChanges(sessionId, signal) {
      return request(sessionPath(sessionId) + "/room-changes", roomChangesResponseSchema, undefined, signal).then(
        (response) => response.changes,
      )
    },

    fetchSongbookSongs(params, signal) {
      return request(
        "/api/v1/songbook/songs",
        songbookListResponseSchema,
        {
          streamer_uid: params.streamerUid,
          q: params.q?.trim() || undefined,
          sort: params.sort ?? "count",
          limit: clampLimit(params.limit, SONGBOOK_PAGE_SIZE, SONGBOOK_PAGE_LIMIT),
          cursor: params.cursor || undefined,
        },
        signal,
      )
    },

    fetchSongbookSong(librarySongId, paramsOrSignal, maybeSignal) {
      const isSignal = paramsOrSignal instanceof AbortSignal
      const params = isSignal ? undefined : paramsOrSignal
      const signal = isSignal ? paramsOrSignal : maybeSignal
      return request(
        songbookSongPath(librarySongId),
        songbookSongDetailSchema,
        { streamer_uid: params?.streamerUid?.trim() || undefined },
        signal,
      )
    },

    fetchSongbookOccurrences(librarySongId, params = {}, signal) {
      return request(
        songbookSongPath(librarySongId) + "/occurrences",
        songbookOccurrencesResponseSchema,
        {
          limit: clampLimit(params.limit, SONGBOOK_PAGE_SIZE, SONGBOOK_PAGE_LIMIT),
          cursor: params.cursor || undefined,
          streamer_uid: params.streamerUid?.trim() || undefined,
        },
        signal,
      )
    },

    fetchStreamerRepertoire(uid, params = {}, signal) {
      return request(
        `/api/v1/streamers/${encodeURIComponent(uid)}/repertoire`,
        repertoireListResponseSchema,
        {
          q: params.q?.trim() || undefined,
          tag: params.tag?.trim() || undefined,
          language: params.language?.trim() || undefined,
          source: params.source,
          featured: params.featured,
          sort: params.sort,
        },
        signal,
      )
    },

    fetchAdminRepertoire(uid, params = {}, signal) {
      return request(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire`,
        repertoireAdminListResponseSchema,
        {
          q: params.q?.trim() || undefined,
          source: params.source,
          include_hidden: params.includeHidden || undefined,
        },
        signal,
      )
    },

    createRepertoireSong(uid, input) {
      return request(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire`,
        repertoireAdminSongSchema,
        undefined,
        undefined,
        { method: "POST", body: input },
      )
    },

    patchRepertoireSong(uid, id, patch) {
      return request(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire/${encodeURIComponent(id)}`,
        repertoireAdminSongSchema,
        undefined,
        undefined,
        { method: "PATCH", body: patch },
      )
    },

    deleteRepertoireSong(uid, id, options) {
      const path = `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire/${encodeURIComponent(id)}`
      const url = options?.hard ? `${path}?hard=true` : path
      return writeRequest(url, "DELETE", undefined, undefined)
    },

    importRepertoire(uid, input) {
      return request(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire/import`,
        repertoireImportResultSchema,
        undefined,
        undefined,
        { method: "POST", body: input },
      )
    },

    syncRepertoire(uid, options) {
      return request(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire/sync`,
        repertoireSyncResultSchema,
        undefined,
        undefined,
        {
          method: "POST",
          body: options?.restoreHidden ? { restore_hidden: true } : {},
        },
      )
    },

    updateRepertoireSettings(uid, input) {
      return request(
        `/api/v1/admin/streamers/${encodeURIComponent(uid)}/repertoire/settings`,
        repertoireSettingsResponseSchema,
        undefined,
        undefined,
        {
          method: "PUT",
          body: input,
        },
      )
    },

    fetchSongbookCalendar(month, params = {}, signal) {
      return request(
        "/api/v1/songbook/calendar",
        songbookCalendarResponseSchema,
        { month, streamer_uid: params.streamerUid?.trim() || undefined },
        signal,
      )
    },

    fetchSongbookSessionSongs(sessionId, signal) {
      return request(
        `/api/v1/songbook/sessions/${encodeURIComponent(sessionId)}/songs`,
        songbookSessionSongsResponseSchema,
        undefined,
        signal,
      )
    },

    fetchSongbookStats(signal) {
      return request("/api/v1/admin/songbook/stats", songbookStatsSchema, undefined, signal)
    },

    fetchLibrarySongs(params, signal) {
      return request(
        "/api/v1/admin/songbook/songs",
        librarySongListResponseSchema,
        {
          q: params.q?.trim() || undefined,
          limit: clampLimit(params.limit, SONGBOOK_PAGE_SIZE, SONGBOOK_PAGE_LIMIT),
          cursor: params.cursor || undefined,
          include_disabled: params.includeDisabled || undefined,
        },
        signal,
      )
    },

    createLibrarySong(input) {
      return request("/api/v1/admin/songbook/songs", librarySongAdminSchema, undefined, undefined, {
        method: "POST",
        body: input,
      })
    },

    patchLibrarySong(librarySongId, patch) {
      return request(librarySongPath(librarySongId), librarySongAdminSchema, undefined, undefined, {
        method: "PATCH",
        body: patch,
      })
    },

    deleteLibrarySong(librarySongId) {
      return writeRequest(librarySongPath(librarySongId), "DELETE", undefined, undefined)
    },

    lookupLyrics(input) {
      return request("/api/v1/admin/songbook/lookup", lookupResponseSchema, undefined, undefined, {
        method: "POST",
        body: {
          provider: input.provider,
          title: input.title.trim(),
          artist: input.artist?.trim() || undefined,
        },
      })
    },

    fetchSongbookReviews(params, signal) {
      return request(
        "/api/v1/admin/songbook/reviews",
        reviewListResponseSchema,
        {
          status: params.status ?? "review",
          streamer_uid: params.streamerUid?.trim() || undefined,
          q: params.q?.trim() || undefined,
          limit: clampLimit(params.limit, SONGBOOK_PAGE_SIZE, SONGBOOK_PAGE_LIMIT),
          cursor: params.cursor || undefined,
        },
        signal,
      )
    },

    updateSongMatch(songId, action) {
      return request(
        `/api/v1/admin/songbook/matches/${encodeURIComponent(songId)}`,
        matchResultSchema,
        undefined,
        undefined,
        { method: "PUT", body: action },
      )
    },

    rescanSongbook(scope) {
      return request("/api/v1/admin/songbook/rescan", rescanResultSchema, undefined, undefined, {
        method: "POST",
        body: scope,
      })
    },
  }
}

export const defaultClient = createApiClient()

export const fetchOverview = defaultClient.fetchOverview
export const ping = defaultClient.ping
export const fetchStatus = defaultClient.fetchStatus
export const fetchAdminSession = defaultClient.fetchAdminSession
export const adminLogin = defaultClient.adminLogin
export const adminLogout = defaultClient.adminLogout
export const fetchAdminSessionList = defaultClient.fetchAdminSessionList
export const withdrawSession = defaultClient.withdrawSession
export const restoreSession = defaultClient.restoreSession
export const fetchStreamerList = defaultClient.fetchStreamerList
export const fetchStreamerProfile = defaultClient.fetchStreamerProfile
export const fetchStreamerTaxonomy = defaultClient.fetchStreamerTaxonomy
export const setStreamerProfile = defaultClient.setStreamerProfile
export const fetchSessionList = defaultClient.fetchSessionList
export const fetchSessionDetail = defaultClient.fetchSessionDetail
export const fetchEventPage = defaultClient.fetchEventPage
export const fetchOnline = defaultClient.fetchOnline
export const fetchRoomChanges = defaultClient.fetchRoomChanges
export const fetchSongbookSongs = defaultClient.fetchSongbookSongs
export const fetchSongbookSong = defaultClient.fetchSongbookSong
export const fetchSongbookOccurrences = defaultClient.fetchSongbookOccurrences
export const fetchSongbookCalendar = defaultClient.fetchSongbookCalendar
export const fetchSongbookSessionSongs = defaultClient.fetchSongbookSessionSongs
export const fetchStreamerRepertoire = defaultClient.fetchStreamerRepertoire
export const fetchAdminRepertoire = defaultClient.fetchAdminRepertoire
export const createRepertoireSong = defaultClient.createRepertoireSong
export const patchRepertoireSong = defaultClient.patchRepertoireSong
export const deleteRepertoireSong = defaultClient.deleteRepertoireSong
export const importRepertoire = defaultClient.importRepertoire
export const syncRepertoire = defaultClient.syncRepertoire
export const updateRepertoireSettings = defaultClient.updateRepertoireSettings
export const fetchSongbookStats = defaultClient.fetchSongbookStats
export const fetchLibrarySongs = defaultClient.fetchLibrarySongs
export const createLibrarySong = defaultClient.createLibrarySong
export const patchLibrarySong = defaultClient.patchLibrarySong
export const deleteLibrarySong = defaultClient.deleteLibrarySong
export const lookupLyrics = defaultClient.lookupLyrics
export const fetchSongbookReviews = defaultClient.fetchSongbookReviews
export const updateSongMatch = defaultClient.updateSongMatch
export const rescanSongbook = defaultClient.rescanSongbook
