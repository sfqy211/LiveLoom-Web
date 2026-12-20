import { HttpResponse, delay, http } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { signedIn, API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import {
  cursorOf,
  eventPageResponse,
  wireDanmaku,
  wireDanmakuSeries,
  wireSuperChat,
} from "@/test/fixtures/api-events"
import {
  onlineSamples,
  roomChanges,
  sessionDetail,
  sessionId,
  sessions,
  UNKNOWN_SESSION_ID,
} from "@/test/fixtures/api-sessions"
import {
  ApiError,
  createApiClient,
  EVENTS_PAGE_LIMIT,
  fetchEventPage,
  fetchOnline,
  fetchRoomChanges,
  fetchSessionDetail,
  fetchSessionList,
  SESSION_LIST_LIMIT,
} from "."

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

/** 断言被拒绝的请求归类成了哪种 ApiError，并把错误交回去供进一步检查。 */
async function expectApiError(promise: Promise<unknown>, kind: string, status: number): Promise<ApiError> {
  const error = await promise.then(
    () => {
      throw new Error("请求应当被拒绝")
    },
    (reason: unknown) => reason,
  )
  expect(error).toBeInstanceOf(ApiError)
  const apiError = error as ApiError
  expect(apiError.name).toBe("ApiError")
  expect(apiError.kind).toBe(kind)
  expect(apiError.status).toBe(status)
  return apiError
}

describe("successful responses", () => {
  it("returns the parsed session list", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })))

    await expect(fetchSessionList({})).resolves.toEqual({ sessions, total: sessions.length })
  })

  it("returns the parsed session detail with per-category counts", async () => {
    const detail = sessionDetail()
    mock.reset(http.get(API_PATH.detail, () => responses.ok(detail)))

    await expect(fetchSessionDetail(sessionId(1))).resolves.toEqual(detail)
    expect(requestsTo(mock.requests, `/api/v1/sessions/${sessionId(1)}`)).toHaveLength(1)
  })

  it("returns one event page and leaves truncated out of the result", async () => {
    mock.reset(
      http.get(API_PATH.events, () =>
        responses.ok(eventPageResponse([wireDanmaku, wireSuperChat], cursorOf(wireSuperChat), 341, true)),
      ),
    )

    const page = await fetchEventPage(sessionId(1), {})
    expect(page.total).toBe(341)
    expect(page.next).toBe(cursorOf(wireSuperChat))
    expect(page.events.map((event) => event.id)).toEqual([wireDanmaku.id, wireSuperChat.id])
    expect(page).not.toHaveProperty("truncated")
  })

  it("returns online samples", async () => {
    mock.reset(http.get(API_PATH.online, () => responses.ok({ session_id: sessionId(1), samples: onlineSamples })))

    await expect(fetchOnline(sessionId(1))).resolves.toEqual(onlineSamples)
  })

  it("returns room changes, keeping null partitions", async () => {
    mock.reset(
      http.get(API_PATH.roomChanges, () => responses.ok({ session_id: sessionId(1), changes: roomChanges })),
    )

    await expect(fetchRoomChanges(sessionId(1))).resolves.toEqual(roomChanges)
  })
})

describe("request construction", () => {
  it("asks for the list cap by default and sends no empty filters", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })))

    await fetchSessionList({ streamer: "   ", date: "" })

    const [url] = requestsTo(mock.requests, "/api/v1/sessions")
    expect(url.pathname).toBe("/api/v1/sessions")
    expect(url.search).toBe(`?limit=${SESSION_LIST_LIMIT}`)
  })

  it("trims and percent-encodes the streamer keyword and the date", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })))

    await fetchSessionList({ streamer: "  小椰 子 ", date: "2026-12-12", limit: 5 })

    const [url] = requestsTo(mock.requests, "/api/v1/sessions")
    expect(url.searchParams.get("streamer")).toBe("小椰 子")
    expect(url.searchParams.get("date")).toBe("2026-12-12")
    expect(url.searchParams.get("limit")).toBe("5")
    // 空格编码成 +：后端按表单规则解码，实测会把 + 还原成空格
    expect(url.search).toContain("streamer=%E5%B0%8F%E6%A4%B0+%E5%AD%90")
  })

  it("clamps the page size to what the backend accepts", async () => {
    mock.reset(
      http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })),
      http.get(API_PATH.events, () => responses.ok(eventPageResponse([], null, 0))),
    )

    await fetchSessionList({ limit: 0 })
    await fetchSessionList({ limit: 99_999 })
    await fetchSessionList({ limit: Number.NaN })
    await fetchSessionList({})
    await fetchEventPage(sessionId(1), { limit: 99_999 })
    await fetchEventPage(sessionId(1), { limit: 1.9 })
    await fetchEventPage(sessionId(1), {})

    expect(
      mock.requests.map((url) => url.searchParams.get("limit")),
    ).toEqual(["1", "200", "200", "200", "2000", "1", String(EVENTS_PAGE_LIMIT)])
  })

  it("percent-encodes the cursor, whose message id may contain colons", async () => {
    const events = wireDanmakuSeries(3)
    const cursor = `${events[0].timestamp * 1000}:a:b:c`
    mock.reset(http.get(API_PATH.events, () => responses.ok(eventPageResponse(events, null, 3))))

    await fetchEventPage(sessionId(1), { after: cursor })

    const [url] = requestsTo(mock.requests, "/events")
    expect(url.search).toContain(`after=${events[0].timestamp * 1000}%3Aa%3Ab%3Ac`)
    expect(url.searchParams.get("after")).toBe(cursor)
  })

  it("sends the category filter", async () => {
    mock.reset(http.get(API_PATH.events, () => responses.ok(eventPageResponse([], null, 0))))

    await fetchEventPage(sessionId(1), { category: "gift" })

    expect(requestsTo(mock.requests, "/events")[0].searchParams.get("category")).toBe("gift")
  })

  it("keeps paths same-origin and relative by default", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions: [], total: 0 })))

    await fetchSessionList({})

    // jsdom 的页面源是 http://localhost:3000：相对路径被解析到页面自己的源上，也就是走代理
    expect(requestsTo(mock.requests, "/api/v1/sessions")[0].origin).toBe("http://localhost:3000")
  })

  it("can be pointed at another origin through baseUrl", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions: [], total: 0 })))
    const api = createApiClient({ baseUrl: "https://archive.example.com/" })

    await api.fetchSessionList({})

    const [url] = requestsTo(mock.requests, "/api/v1/sessions")
    expect(`${url.origin}${url.pathname}`).toBe("https://archive.example.com/api/v1/sessions")
  })
})

describe("error mapping", () => {
  it.each([
    { label: "404 unknown session", status: 404, kind: "missing", respond: () => responses.notFound() },
    { label: "410 withdrawn", status: 410, kind: "missing", respond: () => responses.gone() },
    { label: "400 plain text", status: 400, kind: "invalid", respond: () => responses.badRequest() },
    { label: "422 invalid date", status: 422, kind: "invalid", respond: () => responses.invalid("invalid date") },
    { label: "503 archive unavailable", status: 503, kind: "http", respond: () => responses.unavailable() },
    { label: "502 nginx html", status: 502, kind: "http", respond: () => responses.badGateway() },
  ])("maps $label to $kind", async ({ status, kind, respond }) => {
    mock.reset(http.get(API_PATH.list, respond))

    const error = await expectApiError(fetchSessionList({}), kind, status)
    expect(error.message).not.toContain("<html>")
  })

  it("keeps the backend's reason in the message", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.invalid("invalid date")))

    const error = await expectApiError(fetchSessionList({ date: "2026-13-01" }), "invalid", 422)
    expect(error.message).toContain("invalid date")
  })

  it("maps a failed fetch to network with no status", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.networkFailure()))

    const error = await expectApiError(fetchSessionList({}), "network", 0)
    expect(error.message).toContain("无法连接")
  })

  it("maps a timeout to network", async () => {
    mock.reset(
      http.get(API_PATH.list, async () => {
        await delay("infinite")
        return responses.ok({ sessions, total: sessions.length })
      }),
    )
    const api = createApiClient({ timeoutMs: 50 })

    const error = await expectApiError(api.fetchSessionList({}), "network", 0)
    expect(error.message).toContain("超时")
  })

  it("maps a 2xx body that is not JSON to parse", async () => {
    // 代理配错时 /api 会拿到 index.html，状态码还是 200
    mock.reset(http.get(API_PATH.list, () => HttpResponse.html("<!doctype html><html><body>app shell</body></html>")))

    const error = await expectApiError(fetchSessionList({}), "parse", 200)
    expect(error.message).toContain("无法解析")
  })

  it("maps a 2xx body with the wrong shape to parse and names the offending field", async () => {
    mock.reset(
      http.get(API_PATH.list, () =>
        responses.ok({ sessions: [{ ...sessions[0], live_start_ms: "1797158826000" }] }),
      ),
    )

    const error = await expectApiError(fetchSessionList({}), "parse", 200)
    expect(error.message).toContain("sessions.0.live_start_ms")
  })

  it("maps a 2xx body with a non-UUID session id to parse", async () => {
    mock.reset(
      http.get(API_PATH.list, () => responses.ok({ sessions: [{ ...sessions[0], session_id: "1" }] })),
    )

    const error = await expectApiError(fetchSessionList({}), "parse", 200)
    expect(error.message).toContain("sessions.0.session_id")
  })

  it("refuses an event whose type is not in the shared dictionary", async () => {
    mock.reset(
      http.get(API_PATH.events, () =>
        responses.ok(eventPageResponse([{ ...wireDanmaku, type: "someFutureEvent" }], null, 1)),
      ),
    )

    const error = await expectApiError(fetchEventPage(sessionId(1), {}), "parse", 200)
    expect(error.message).toContain("events.0.type")
  })

  it("does not turn a missing session into an empty result", async () => {
    mock.reset(http.get(API_PATH.detail, () => responses.notFound()))

    await expectApiError(fetchSessionDetail(UNKNOWN_SESSION_ID), "missing", 404)
  })
})

describe("cancellation", () => {
  it("rethrows the abort when the signal is already aborted", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })))
    const controller = new AbortController()
    controller.abort()

    await expect(fetchSessionList({}, controller.signal)).rejects.toMatchObject({ name: "AbortError" })
    expect(mock.requests).toHaveLength(0)
  })

  it("rethrows the abort when the caller cancels mid-flight", async () => {
    mock.reset(
      http.get(API_PATH.list, async () => {
        await delay(5_000)
        return responses.ok({ sessions, total: sessions.length })
      }),
    )
    const controller = new AbortController()
    const pending = fetchSessionList({}, controller.signal)

    await new Promise((resolve) => setTimeout(resolve, 20))
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: "AbortError" })
    await expect(pending).rejects.not.toBeInstanceOf(ApiError)
  })

  it("rethrows the caller's custom abort reason untouched", async () => {
    mock.reset(
      http.get(API_PATH.list, async () => {
        await delay(5_000)
        return responses.ok({ sessions, total: sessions.length })
      }),
    )
    const controller = new AbortController()
    const reason = new Error("筛选条件变了")
    const pending = fetchSessionList({}, controller.signal)

    await new Promise((resolve) => setTimeout(resolve, 20))
    controller.abort(reason)

    await expect(pending).rejects.toBe(reason)
  })
})

describe("管理端凭据", () => {
  it("登录把密码放进 JSON body，响应只用 cookie 表达会话", async () => {
    let body: unknown
    mock.reset(
      http.post("*/api/v1/admin/login", async ({ request }) => {
        body = await request.json()
        return responses.ok(signedIn)
      }),
    )

    const client = createApiClient()
    await expect(client.adminLogin({ username: "owner", password: "hunter2" })).resolves.toEqual(signedIn)
    expect(body).toEqual({ username: "owner", password: "hunter2" })
  })

  it("浏览器里不再附带任何 Authorization 头", async () => {
    const seen: Array<string | null> = []
    mock.reset(
      http.put(API_PATH.adminProfile, ({ request }) => {
        seen.push(request.headers.get("authorization"))
        return responses.ok({ streamer_uid: "42", org: null, division: null })
      }),
    )

    const client = createApiClient()
    await client.setStreamerProfile("42", { org: "社团", division: "分区" })
    expect(seen).toEqual([null])
  })

  it("编辑归属不发送 avatar_url，显式清空时才发 null", async () => {
    const bodies: unknown[] = []
    mock.reset(
      http.put(API_PATH.adminProfile, async ({ request }) => {
        bodies.push(await request.json())
        return responses.ok({ streamer_uid: "42", org: null, division: null })
      }),
    )

    const client = createApiClient()
    await client.setStreamerProfile("42", { org: "社团", division: "分区" })
    await client.setStreamerProfile("42", { org: "社团", division: "分区", avatarUrl: null })
    await client.setStreamerProfile("42", {
      org: "社团",
      division: "分区",
      avatarUrl: "https://example.com/avatar.jpg",
    })
    expect(bodies).toEqual([
      { org: "社团", division: "分区" },
      { org: "社团", division: "分区", avatar_url: null },
      { org: "社团", division: "分区", avatar_url: "https://example.com/avatar.jpg" },
    ])
  })

  it("撤回是 DELETE，恢复是 POST，都不带 body", async () => {
    const calls: Array<{ method: string; url: string }> = []
    mock.reset(
      http.delete("*/api/v1/admin/sessions/:id", ({ request }) => {
        calls.push({ method: request.method, url: request.url })
        return new HttpResponse(null, { status: 204 })
      }),
      http.post("*/api/v1/admin/sessions/:id/restore", ({ request }) => {
        calls.push({ method: request.method, url: request.url })
        return new HttpResponse(null, { status: 204 })
      }),
    )

    const client = createApiClient()
    await client.withdrawSession("abc")
    await client.restoreSession("abc")

    expect(calls.map((call) => call.method)).toEqual(["DELETE", "POST"])
    expect(calls[0].url).toContain("/api/v1/admin/sessions/abc")
    expect(calls[1].url).toContain("/api/v1/admin/sessions/abc/restore")
  })

  it("服务端拒绝时归成 ApiError，调用方能按 kind 提示", async () => {
    mock.reset(http.put(API_PATH.adminProfile, () => responses.notFound()))

    const client = createApiClient()
    await expect(
      client.setStreamerProfile("999", { org: null, division: null, avatarUrl: null }),
    ).rejects.toMatchObject({
      kind: "missing",
    })
  })
})
