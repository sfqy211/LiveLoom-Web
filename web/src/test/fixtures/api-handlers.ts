/**
 * 归档接口的 MSW 替身。每个测试文件各自 createApiMock()，不跨文件共享状态。
 *
 * 匹配路径用通配前缀打头（比如 `*.api/v1/sessions` 去掉中间那个点）：vitest 的 jsdom 环境里
 * 页面源是 http://localhost:3000，数据层发的是同源相对路径，通配前缀对任何源都成立。
 */
import { http, HttpResponse, type JsonBodyType } from "msw"
import { setupServer, type SetupServer } from "msw/node"
import type { AnyHandler } from "msw"

export const API_PATH = {
  overview: "*/api/v1/overview",
  streamers: "*/api/v1/streamers",
  streamerProfile: "*/api/v1/streamers/:uid",
  streamerTaxonomy: "*/api/v1/streamers/taxonomy",
  adminMe: "*/api/v1/admin/me",
  adminProfile: "*/api/v1/admin/streamers/:uid/profile",
  adminSessions: "*/api/v1/admin/sessions",
  adminStreamers: "*/api/v1/admin/streamers",
  list: "*/api/v1/sessions",
  detail: "*/api/v1/sessions/:id",
  events: "*/api/v1/sessions/:id/events",
  online: "*/api/v1/sessions/:id/online",
  roomChanges: "*/api/v1/sessions/:id/room-changes",
  // 歌单 / 日程（公开）
  songbookSongs: "*/api/v1/songbook/songs",
  songbookSong: "*/api/v1/songbook/songs/:id",
  songbookOccurrences: "*/api/v1/songbook/songs/:id/occurrences",
  songbookCalendar: "*/api/v1/songbook/calendar",
  songbookSessionSongs: "*/api/v1/songbook/sessions/:id/songs",
  streamerRepertoire: "*/api/v1/streamers/:uid/repertoire",
  // 曲库与演唱识别（管理端）
  adminRepertoire: "*/api/v1/admin/streamers/:uid/repertoire",
  adminRepertoireItem: "*/api/v1/admin/streamers/:uid/repertoire/:id",
  adminRepertoireImport: "*/api/v1/admin/streamers/:uid/repertoire/import",
  adminRepertoireSync: "*/api/v1/admin/streamers/:uid/repertoire/sync",
  adminRepertoireSettings: "*/api/v1/admin/streamers/:uid/repertoire/settings",
  adminSongbookStats: "*/api/v1/admin/songbook/stats",
  adminSongbookSongs: "*/api/v1/admin/songbook/songs",
  adminSongbookSong: "*/api/v1/admin/songbook/songs/:id",
  adminSongbookLookup: "*/api/v1/admin/songbook/lookup",
  adminSongbookReviews: "*/api/v1/admin/songbook/reviews",
  adminSongbookMatch: "*/api/v1/admin/songbook/matches/:id",
  adminSongbookRescan: "*/api/v1/admin/songbook/rescan",
} as const

export interface ApiMock {
  server: SetupServer
  /** 本轮测试里打到归档接口的请求，按先后顺序。每次 reset() 都会清空。 */
  requests: URL[]
  listen(): void
  reset(...handlers: Array<AnyHandler>): void
  close(): void
}

export function createApiMock(...handlers: Array<AnyHandler>): ApiMock {
  const announcements = http.get("*/api/v1/announcements", () => HttpResponse.json([]))
  const ping = http.get("*/api/v1/ping", () => new HttpResponse(null, { status: 204 }))
  const emptyRepertoire = http.get("*/api/v1/streamers/:uid/repertoire", ({ params }) =>
    HttpResponse.json({
      streamer_uid: String(params.uid),
      total: 0,
      tags: [],
      languages: [],
      updated_at_ms: null,
      items: [],
    }),
  )
  const server = setupServer(...handlers, announcements, emptyRepertoire, ping)
  const requests: URL[] = []
  server.events.on("request:start", ({ request }) => {
    requests.push(new URL(request.url))
  })
  return {
    server,
    requests,
    // 没有对应 handler 的请求直接报错：漏掉某个接口不应该悄悄打到真实网络
    listen() {
      server.listen({ onUnhandledFrame: "error" })
    },
    reset(...next) {
      requests.length = 0
      if (next.length) server.resetHandlers(...next, announcements, emptyRepertoire, ping)
      else server.resetHandlers()
    },
    close() {
      server.close()
    },
  }
}

/** 只看某个接口上的请求。 */
export function requestsTo(requests: URL[], pathnameSuffix: string): URL[] {
  return requests.filter((url) => url.pathname.endsWith(pathnameSuffix))
}

export const responses = {
  ok: (body: JsonBodyType) => HttpResponse.json(body),

  notFound: (reason = "unknown session") => HttpResponse.json({ error: reason }, { status: 404 }),

  gone: (reason = "session withdrawn") => HttpResponse.json({ error: reason }, { status: 410 }),

  invalid: (reason: string) => HttpResponse.json({ error: reason }, { status: 422 }),

  // 查询参数类型错误时 axum 回的是纯文本
  badRequest: () =>
    new HttpResponse("Failed to deserialize query string: limit: invalid digit found in string", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    }),

  unavailable: () => HttpResponse.json({ error: "archive unavailable; retry" }, { status: 503 }),

  // 后端没起来时 nginx 回的页面
  badGateway: () =>
    HttpResponse.html(
      "<html><head><title>502 Bad Gateway</title></head><body><center><h1>502 Bad Gateway</h1></center><hr><center>nginx</center></body></html>",
      { status: 502 },
    ),

  // fetch 直接失败：断网、DNS 解析不了
  networkFailure: () => HttpResponse.error(),
}

export const signedIn = {
  authenticated: true,
  account: { id: "415bb111-436c-4df5-8605-fd5c4f85ba6c", username: "owner", role: "super_admin" },
}
