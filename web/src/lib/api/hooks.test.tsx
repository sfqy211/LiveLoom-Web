import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import { http } from "msw"
import type { PropsWithChildren } from "react"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import {
  cursorOf,
  eventPageResponse,
  paginate,
  wireDanmaku,
  wireDanmakuSeries,
  wireGift,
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
  SESSION_LIST_POLL_MS,
  useSessionDetail,
  useSessionEvents,
  useSessionList,
  useSessionOnline,
  useSessionRoomChanges,
} from "."

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => {
  mock.reset()
  vi.useRealTimers()
})
afterAll(() => mock.close())

/** 每个用例一个全新的 QueryClient：缓存不跨用例，免得上一条的数据被这一条捡到。 */
function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      // hook 对可重试的错误会重试一次，把间隔压到最小免得测试空等
      queries: { retry: false, retryDelay: 1 },
    },
  })
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  }
}

/** 像 true 后端那样按 after 游标逐页吐数据的 handler：没有 after 给第一页，之后给「next 等于这个游标」的那一页的下一页。 */
function pagedEvents(pages: Array<{ events: object[]; next: string | null; total: number }>) {
  return http.get(API_PATH.events, ({ request }) => {
    const after = new URL(request.url).searchParams.get("after")
    const index = after === null ? 0 : pages.findIndex((page) => page.next === after) + 1
    const page = pages[index] ?? { events: [], next: null, total: 0 }
    return responses.ok({ ...page, truncated: page.total > 2000 })
  })
}

/**
 * 假时钟下的一次请求要跨好几个事件循环 tick 才能落地。这里按 5ms 的小步往前拨，
 * 直到条件成立，并把拨过的毫秒数记在账上，方便后面的断言精确落在轮询间隔上。
 */
function createClock() {
  let now = 0
  return {
    get now() {
      return now
    },
    async advanceTo(target: number, settled?: () => boolean) {
      if (target > now) {
        await vi.advanceTimersByTimeAsync(target - now)
        now = target
      }
      if (!settled) return
      for (let step = 0; !settled(); step += 1) {
        if (step > 400) throw new Error(`虚拟时间拨到 ${now}ms 时条件仍未成立`)
        await vi.advanceTimersByTimeAsync(5)
        now += 5
      }
    },
  }
}

describe("useSessionEvents", () => {
  it("is pending until the first page arrives, then reports the total and a next page", async () => {
    mock.reset(pagedEvents(paginate(wireDanmakuSeries(450), 200)))

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })

    expect(result.current.isPending).toBe(true)
    expect(result.current.events).toEqual([])
    expect(result.current.error).toBeNull()

    await waitFor(() => expect(result.current.isPending).toBe(false))

    expect(result.current.isError).toBe(false)
    expect(result.current.events).toHaveLength(200)
    expect(result.current.events[0].content).toBe("第 1 条")
    expect(result.current.total).toBe(450)
    expect(result.current.hasNextPage).toBe(true)
  })

  it("carries the cursor to the next page, percent-encoded", async () => {
    const series = wireDanmakuSeries(450)
    mock.reset(pagedEvents(paginate(series, 200)))

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))

    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(400))

    const [first, second] = requestsTo(mock.requests, "/events")
    expect(first.searchParams.has("after")).toBe(false)
    expect(second.searchParams.get("after")).toBe(cursorOf(series[199]))
    // 游标里的冒号被编码，后端才能把它当成一个完整的 query 值
    expect(second.search).toContain(`after=${series[199].timestamp * 1000}%3A`)
  })

  it("flattens every page in order without duplicates and stops at the last page", async () => {
    const series = wireDanmakuSeries(450)
    mock.reset(pagedEvents(paginate(series, 200)))

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(400))
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(450))

    expect(result.current.events.map((event) => event.id)).toEqual(series.map((event) => event.id))
    expect(new Set(result.current.events.map((event) => event.id)).size).toBe(450)
    expect(result.current.hasNextPage).toBe(false)
    expect(result.current.isFetchingNextPage).toBe(false)
    expect(requestsTo(mock.requests, "/events")).toHaveLength(3)

    // 已经到底：再按一次也不会多打请求
    act(() => result.current.fetchNextPage())
    expect(requestsTo(mock.requests, "/events")).toHaveLength(3)
  })

  it("has no next page once the backend stops handing out a cursor", async () => {
    mock.reset(pagedEvents(paginate(wireDanmakuSeries(50), 200)))

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))

    expect(result.current.events).toHaveLength(50)
    expect(result.current.hasNextPage).toBe(false)
    expect(requestsTo(mock.requests, "/events")).toHaveLength(1)
  })

  it("lets only the cursor, never truncated, decide whether there is a next page", async () => {
    const full = wireDanmakuSeries(200)
    // 总数超过 2000 时后端会带 truncated: true，它和「这一页后面还有没有」无关
    mock.reset(pagedEvents([{ events: full, next: null, total: 5_000 }]))

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.total).toBe(5_000)
    expect(result.current.hasNextPage).toBe(false)
  })

  it("keeps a next page available when truncated is set but a cursor is still given", async () => {
    const full = wireDanmakuSeries(200)
    mock.reset(
      pagedEvents([
        { events: full, next: cursorOf(full[199]), total: 5_000 },
        { events: wireDanmakuSeries(10, full[199].timestamp + 1).map((event) => ({ ...event, id: `tail-${event.id}` })), next: null, total: 5_000 },
      ]),
    )

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.hasNextPage).toBe(true)

    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(210))
    expect(result.current.hasNextPage).toBe(false)
  })

  it("removes the overlap when pages come back with duplicated rows", async () => {
    const series = wireDanmakuSeries(400)
    mock.reset(
      pagedEvents([
        { events: series.slice(0, 200), next: cursorOf(series[199]), total: 400 },
        // 第二页开头把第一页的末尾两条又带了一遍
        { events: series.slice(198), next: null, total: 400 },
      ]),
    )

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(400))

    expect(result.current.events.map((event) => event.id)).toEqual(series.map((event) => event.id))
  })

  it("absorbs the empty trailing page the backend sends when the total is a multiple of the page size", async () => {
    mock.reset(pagedEvents(paginate(wireDanmakuSeries(400), 200)))

    const { result } = renderHook(() => useSessionEvents(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(400))

    // 两页都取满了，后端仍给出游标
    expect(result.current.events).toHaveLength(400)
    expect(result.current.hasNextPage).toBe(true)

    // 于是再多请求一次，拿回一页空的
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.hasNextPage).toBe(false))

    expect(result.current.events).toHaveLength(400)
    expect(requestsTo(mock.requests, "/events")).toHaveLength(3)
  })

  it("treats a different category as a different query", async () => {
    const byCategory: Record<string, object[]> = { chat: [wireDanmaku], gift: [wireGift] }
    mock.reset(
      http.get(API_PATH.events, ({ request }) => {
        const category = new URL(request.url).searchParams.get("category") ?? "all"
        const events = byCategory[category] ?? [wireDanmaku, wireGift]
        return responses.ok(eventPageResponse(events, null, events.length))
      }),
    )

    const { result, rerender } = renderHook(
      ({ category }: { category: "chat" | "gift" }) => useSessionEvents(sessionId(1), { category }),
      { wrapper: createWrapper(), initialProps: { category: "chat" } },
    )
    await waitFor(() => expect(result.current.events).toHaveLength(1))
    expect(result.current.events[0].type).toBe("danmaku")

    rerender({ category: "gift" })
    await waitFor(() => expect(result.current.events[0]?.type).toBe("gift"))
    expect(requestsTo(mock.requests, "/events")[1].searchParams.get("category")).toBe("gift")

    // 切回刚才的栏目：缓存命中，不再发请求
    rerender({ category: "chat" })
    expect(result.current.events[0].type).toBe("danmaku")
    expect(requestsTo(mock.requests, "/events")).toHaveLength(2)
  })

  it("exposes the error kind for the page to explain", async () => {
    mock.reset(http.get(API_PATH.events, () => responses.notFound()))

    const { result } = renderHook(() => useSessionEvents(UNKNOWN_SESSION_ID), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error?.kind).toBe("missing")
    expect(result.current.events).toEqual([])
  })
})

describe("useSessionList", () => {
  it("loads the list for the given filters and keeps blank filters out of the request", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })))

    const { result } = renderHook(() => useSessionList({}), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.data).toEqual(sessions)

    expect(requestsTo(mock.requests, "/api/v1/sessions")[0].search).toBe("?limit=200")
  })

  it("keeps the previous list on screen while the filters are changing", async () => {
    const filtered = sessions.filter((session) => session.streamer_name === "夜航星")
    // 闸门在渲染之前就建好：带筛选的那个请求不管什么时候到，都会停在这里等放行
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    mock.reset(
      http.get(API_PATH.list, async ({ request }) => {
        if (new URL(request.url).searchParams.has("streamer")) {
          await gate
          return responses.ok({ sessions: filtered, total: filtered.length })
        }
        return responses.ok({ sessions, total: sessions.length })
      }),
    )

    const { result, rerender } = renderHook((filters: { streamer?: string }) => useSessionList(filters), {
      wrapper: createWrapper(),
      initialProps: {},
    })
    await waitFor(() => expect(result.current.data).toEqual(sessions))

    rerender({ streamer: "夜航星" })

    // 新结果还没回来：旧列表仍在，只是标记成了占位数据
    expect(result.current.data).toEqual(sessions)
    expect(result.current.isPlaceholderData).toBe(true)
    expect(result.current.isFetching).toBe(true)
    expect(result.current.isSuccess).toBe(true)

    release()
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false))

    expect(result.current.data).toEqual(filtered)
    expect(requestsTo(mock.requests, "/api/v1/sessions")[1].searchParams.get("streamer")).toBe("夜航星")
  })

  it("polls on a 15 second beat while a session is still being recorded, then stops", async () => {
    vi.useFakeTimers()
    const ended = sessions.map((session) => ({ ...session, ended: true }))
    let served = 0
    // 第一次返回录制中的一场，第二次（也就是第一次轮询）返回全部结束
    mock.reset(
      http.get(API_PATH.list, () => responses.ok({ sessions: (served += 1) === 1 ? sessions : ended, total: (served += 1) === 1 ? sessions : ended.length })),
    )
    const clock = createClock()

    const { result } = renderHook(() => useSessionList({}), { wrapper: createWrapper() })

    await clock.advanceTo(0, () => result.current.isSuccess === true)
    expect(result.current.data).toEqual(sessions)
    expect(mock.requests).toHaveLength(1)

    // 没到间隔不轮询，到了才轮询
    await clock.advanceTo(SESSION_LIST_POLL_MS - 1)
    expect(mock.requests).toHaveLength(1)
    await clock.advanceTo(SESSION_LIST_POLL_MS, () => result.current.data?.every((session) => session.ended) === true)
    expect(mock.requests).toHaveLength(2)

    // 已经没有录制中的场次：之后再也不会轮询
    await clock.advanceTo(8 * SESSION_LIST_POLL_MS)
    expect(mock.requests).toHaveLength(2)
  })

  it("does not poll when every session has already ended", async () => {
    vi.useFakeTimers()
    const ended = sessions.map((session) => ({ ...session, ended: true }))
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions: ended, total: ended.length })))
    const clock = createClock()

    const { result } = renderHook(() => useSessionList({}), { wrapper: createWrapper() })

    await clock.advanceTo(0, () => result.current.isSuccess === true)
    expect(result.current.data).toHaveLength(ended.length)

    await clock.advanceTo(4 * SESSION_LIST_POLL_MS)
    expect(mock.requests).toHaveLength(1)
  })

  it("does not poll an empty list", async () => {
    vi.useFakeTimers()
    mock.reset(http.get(API_PATH.list, () => responses.ok({ sessions: [], total: 0 })))
    const clock = createClock()

    const { result } = renderHook(() => useSessionList({ streamer: "查无此人" }), { wrapper: createWrapper() })

    await clock.advanceTo(0, () => result.current.isSuccess === true)
    expect(result.current.data).toEqual([])

    await clock.advanceTo(4 * SESSION_LIST_POLL_MS)
    expect(mock.requests).toHaveLength(1)
  })

  it("exposes the error kind for the page to explain", async () => {
    mock.reset(http.get(API_PATH.list, () => responses.badGateway()))

    const { result } = renderHook(() => useSessionList({}), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error?.kind).toBe("http")
    expect(result.current.error?.status).toBe(502)
  })
})

describe("useSessionDetail / useSessionOnline / useSessionRoomChanges", () => {
  it("loads the detail of a session", async () => {
    mock.reset(http.get(API_PATH.detail, () => responses.ok(sessionDetail())))

    const { result } = renderHook(() => useSessionDetail(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual(sessionDetail())
    expect(requestsTo(mock.requests, `/api/v1/sessions/${sessionId(1)}`)).toHaveLength(1)
  })

  it("loads the online curve", async () => {
    mock.reset(http.get(API_PATH.online, () => responses.ok({ session_id: sessionId(1), samples: onlineSamples })))

    const { result } = renderHook(() => useSessionOnline(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual(onlineSamples)
  })

  it("loads the room changes", async () => {
    mock.reset(http.get(API_PATH.roomChanges, () => responses.ok({ session_id: sessionId(1), changes: roomChanges })))

    const { result } = renderHook(() => useSessionRoomChanges(sessionId(1)), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(result.current.data).toEqual(roomChanges)
  })

  it("reports a missing session instead of empty data", async () => {
    mock.reset(
      http.get(API_PATH.detail, () => responses.notFound()),
      http.get(API_PATH.online, () => responses.notFound()),
      http.get(API_PATH.roomChanges, () => responses.notFound()),
    )
    const wrapper = createWrapper()

    const detail = renderHook(() => useSessionDetail(UNKNOWN_SESSION_ID), { wrapper })
    const online = renderHook(() => useSessionOnline(UNKNOWN_SESSION_ID), { wrapper })
    const changes = renderHook(() => useSessionRoomChanges(UNKNOWN_SESSION_ID), { wrapper })

    await waitFor(() => {
      expect(detail.result.current.error?.kind).toBe("missing")
      expect(online.result.current.error?.kind).toBe("missing")
      expect(changes.result.current.error?.kind).toBe("missing")
    })
    expect(detail.result.current.data).toBeUndefined()
  })

  it("polls on the interval it is given, and not at all without one", async () => {
    vi.useFakeTimers()
    mock.reset(
      http.get(API_PATH.online, () => responses.ok({ session_id: sessionId(1), samples: onlineSamples })),
      http.get(API_PATH.roomChanges, () => responses.ok({ session_id: sessionId(1), changes: roomChanges })),
      http.get(API_PATH.detail, () => responses.ok(sessionDetail())),
    )
    const wrapper = createWrapper()
    const clock = createClock()
    const INTERVAL = 2_000

    const quiet = renderHook(() => useSessionOnline(sessionId(1)), { wrapper })
    const polling = renderHook(() => useSessionRoomChanges(sessionId(1), { refetchInterval: INTERVAL }), { wrapper })
    const detail = renderHook(() => useSessionDetail(sessionId(1), { refetchInterval: INTERVAL }), { wrapper })
    const detailPath = `/api/v1/sessions/${sessionId(1)}`
    const count = (suffix: string) => requestsTo(mock.requests, suffix).length

    await clock.advanceTo(0, () => quiet.result.current.isSuccess && polling.result.current.isSuccess)
    expect(quiet.result.current.data).toEqual(onlineSamples)
    expect(polling.result.current.data).toEqual(roomChanges)
    expect(detail.result.current.data).toEqual(sessionDetail())
    expect(count("/online")).toBe(1)
    expect(count("/room-changes")).toBe(1)
    expect(count(detailPath)).toBe(1)

    await clock.advanceTo(INTERVAL - 1)
    expect(count("/online")).toBe(1)
    expect(count("/room-changes")).toBe(1)
    expect(count(detailPath)).toBe(1)

    await clock.advanceTo(INTERVAL, () => count("/room-changes") >= 2 && count(detailPath) >= 2)
    expect(count("/online")).toBe(1)
    expect(count("/room-changes")).toBe(2)
    expect(count(detailPath)).toBe(2)

    await clock.advanceTo(3 * INTERVAL, () => count("/room-changes") >= 3 && count(detailPath) >= 3)
    expect(count("/online")).toBe(1)
  })
})
