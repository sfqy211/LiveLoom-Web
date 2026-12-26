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
  UNKNOWN_SESSION_ID,
} from "@/test/fixtures/api-sessions"
import { OCCURRENCES, SONGS } from "@/test/fixtures/api-songbook"
import {
  useSessionDetail,
  useSessionEvents,
  useSessionOnline,
  useSessionRoomChanges,
  useSongbookOccurrences,
  useSongbookSongs,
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

  it("从定位点向前、向后翻页时保留搜索和时间范围，定位时间只用于首屏", async () => {
    const series = wireDanmakuSeries(4)
    const before = cursorOf(series[1])
    const after = cursorOf(series[2])
    mock.reset(http.get(API_PATH.events, ({ request }) => {
      const params = new URL(request.url).searchParams
      if (params.has("before")) return responses.ok(eventPageResponse(series.slice(0, 1), before, 4))
      if (params.has("after")) return responses.ok(eventPageResponse(series.slice(3), null, 4))
      return responses.ok({ ...eventPageResponse(series.slice(1, 3), after, 4), previous: before })
    }))
    const options = { atMs: 2000, fromMs: 1000, toMs: 5000, q: "观众100%" }
    const { result } = renderHook(() => useSessionEvents(sessionId(1), options), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.hasPreviousPage).toBe(true))
    act(() => result.current.fetchPreviousPage())
    await waitFor(() => expect(result.current.events).toHaveLength(3))
    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.events).toHaveLength(4))
    expect(result.current.events.map((event) => event.id)).toEqual(series.map((event) => event.id))
    const queries = requestsTo(mock.requests, "/events").map((url) => url.searchParams)
    expect(queries[0].get("at_ms")).toBe("2000")
    expect(queries[1].get("before")).toBe(before)
    expect(queries[2].get("after")).toBe(after)
    for (const query of queries.slice(1)) {
      expect(query.has("at_ms")).toBe(false)
      expect(query.get("from_ms")).toBe("1000")
      expect(query.get("to_ms")).toBe("5000")
      expect(query.get("q")).toBe("观众100%")
      expect(query.has("author")).toBe(false)
    }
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

/** 像真后端那样按 cursor 逐页吐数据的歌单接口。 */
function pagedSongs(pages: Array<{ items: object[]; next_cursor: string | null; total: number }>) {
  return http.get(API_PATH.songbookSongs, ({ request }) => {
    const cursor = new URL(request.url).searchParams.get("cursor")
    const index = cursor === null ? 0 : pages.findIndex((page) => page.next_cursor === cursor) + 1
    return responses.ok(pages[index] ?? { items: [], next_cursor: null, total: 0 })
  })
}

const songListRequests = () => requestsTo(mock.requests, "/api/v1/songbook/songs")

describe("useSongbookSongs", () => {
  it("首页不带 cursor，带回 total；next_cursor 为 null 就没有下一页，再按也不会多请求", async () => {
    mock.reset(pagedSongs([{ items: SONGS.slice(0, 2), next_cursor: null, total: 2 }]))

    const { result } = renderHook(() => useSongbookSongs("433351", { sort: "count" }), { wrapper: createWrapper() })
    expect(result.current.isPending).toBe(true)
    expect(result.current.items).toEqual([])
    await waitFor(() => expect(result.current.isPending).toBe(false))

    expect(result.current.items.map((song) => song.title)).toEqual(["夜曲", "晴天"])
    expect(result.current.total).toBe(2)
    expect(result.current.hasNextPage).toBe(false)
    expect(songListRequests()[0].searchParams.get("streamer_uid")).toBe("433351")
    expect(songListRequests()[0].searchParams.has("cursor")).toBe(false)

    act(() => result.current.fetchNextPage())
    expect(songListRequests()).toHaveLength(1)
  })

  it("有 next_cursor 时带上它请求下一页，摊平两页并去掉重叠，到底后停止", async () => {
    mock.reset(pagedSongs([
      { items: SONGS.slice(0, 2), next_cursor: "c2", total: 3 },
      // 第二页开头把第一页的末尾又带了一遍
      { items: SONGS.slice(1), next_cursor: null, total: 3 },
    ]))

    const { result } = renderHook(() => useSongbookSongs("433351", { sort: "count" }), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isPending).toBe(false))
    expect(result.current.hasNextPage).toBe(true)

    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.items).toHaveLength(3))

    expect(result.current.items.map((song) => song.title)).toEqual(["夜曲", "晴天", "Lemon"])
    expect(result.current.hasNextPage).toBe(false)
    expect(songListRequests()).toHaveLength(2)
    expect(songListRequests()[1].searchParams.get("cursor")).toBe("c2")
    expect(result.current.total).toBe(3)
  })

  it("关键词与排序进缓存键：切回去命中缓存，不再发请求", async () => {
    mock.reset(pagedSongs([{ items: SONGS, next_cursor: null, total: 3 }]))

    const { result, rerender } = renderHook(
      ({ q, sort }: { q?: string; sort: "count" | "recent" }) => useSongbookSongs("433351", { q, sort }),
      { wrapper: createWrapper(), initialProps: { sort: "count" } },
    )
    await waitFor(() => expect(result.current.isPending).toBe(false))

    rerender({ q: "夜曲", sort: "recent" })
    await waitFor(() => expect(songListRequests()).toHaveLength(2))
    expect(songListRequests()[1].searchParams.get("q")).toBe("夜曲")
    expect(songListRequests()[1].searchParams.get("sort")).toBe("recent")
    await waitFor(() => expect(result.current.isPlaceholderData).toBe(false))

    rerender({ sort: "count" })
    expect(result.current.isPlaceholderData).toBe(false)
    expect(songListRequests()).toHaveLength(2)
  })

  it("报错时把错误的种类交出去，不把失败伪装成空列表", async () => {
    mock.reset(http.get(API_PATH.songbookSongs, () => responses.unavailable()))

    const { result } = renderHook(() => useSongbookSongs("433351", { sort: "count" }), { wrapper: createWrapper() })
    await waitFor(() => expect(result.current.isError).toBe(true))

    expect(result.current.error?.kind).toBe("http")
    expect(result.current.total).toBeUndefined()
    expect(result.current.hasNextPage).toBe(false)
  })
})

describe("useSongbookOccurrences", () => {
  it("没有选中歌曲时不发请求；启用后按游标翻页", async () => {
    mock.reset(http.get(API_PATH.songbookOccurrences, ({ request }) => responses.ok(
      new URL(request.url).searchParams.has("cursor") ? { items: [], next_cursor: null } : { items: [{ ...OCCURRENCES[0] }], next_cursor: "next" },
    )))

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useSongbookOccurrences("10000000-0000-4000-8000-000000000001", { enabled }),
      { wrapper: createWrapper(), initialProps: { enabled: false } },
    )
    expect(requestsTo(mock.requests, "/occurrences")).toHaveLength(0)

    rerender({ enabled: true })
    await waitFor(() => expect(result.current.items).toHaveLength(1))
    expect(result.current.hasNextPage).toBe(true)

    act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.hasNextPage).toBe(false))
    const urls = requestsTo(mock.requests, "/occurrences")
    expect(urls).toHaveLength(2)
    expect(urls[0].pathname).toBe("/api/v1/songbook/songs/10000000-0000-4000-8000-000000000001/occurrences")
    expect(urls[0].searchParams.has("cursor")).toBe(false)
    expect(urls[1].searchParams.get("cursor")).toBe("next")
  })
})
