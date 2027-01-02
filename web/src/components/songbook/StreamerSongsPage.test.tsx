import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, type RequestHandler } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture } from "@/test/fixtures/api-overview"
import { librarySongId, OCCURRENCES, SONGS } from "@/test/fixtures/api-songbook"
import { sessionId } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

const UID = STREAMERS[0].streamer_uid
const PATH = `/streamers/${UID}/songs`
const SONGS_API = "/api/v1/songbook/songs"

const profileHandler = () =>
  http.get(API_PATH.streamerProfile, ({ request }) => {
    const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
    return responses.ok(streamerProfileFixture(STREAMERS[0], days))
  })

/** 按关键词、排序过滤，再按游标分页。游标是下一页的起始下标。 */
function songsHandler(list = SONGS, pageSize = list.length): RequestHandler {
  return http.get(API_PATH.songbookSongs, ({ request }) => {
    const params = new URL(request.url).searchParams
    const q = params.get("q")?.trim()
    const sort = params.get("sort") ?? "count"
    const matched = list.filter((song) => !q || song.title.includes(q) || song.artist.includes(q))
    const sorted = [...matched].sort((a, b) =>
      sort === "title" ? a.title.localeCompare(b.title)
        : sort === "recent" ? b.last_sung_at_ms - a.last_sung_at_ms
          : b.sing_count - a.sing_count)
    const start = Number(params.get("cursor") ?? 0)
    const items = sorted.slice(start, start + pageSize)
    return responses.ok({ items, next_cursor: start + pageSize < sorted.length ? String(start + pageSize) : null, total: matched.length })
  })
}

const occurrenceHandlers = (): RequestHandler[] => [
  http.get(`${API_PATH.songbookSong}`, ({ request }) => {
    const id = new URL(request.url).pathname.split("/").at(-1)
    const song = SONGS.find((item) => item.library_song_id === id)
    if (!song) return responses.notFound("unknown song")
    return responses.ok(songDetail(song))
  }),
  http.get(API_PATH.songbookOccurrences, ({ request }) => {
    const id = new URL(request.url).pathname.split("/").at(-2)
    return responses.ok({ items: id === librarySongId(1) ? OCCURRENCES : [], next_cursor: null })
  }),
]

/** 单曲摘要不带 streamers。 */
function songDetail(song: (typeof SONGS)[number]) {
  const { streamers, ...detail } = song
  void streamers
  return detail
}

async function renderSongs(entry = PATH, handlers: RequestHandler[] = [profileHandler(), songsHandler()]) {
  mock.reset(...handlers)
  const queryClient = newQueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [entry] }),
    context: { queryClient },
    parseSearch,
    stringifySearch,
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { router }
}

const songRequests = () => requestsTo(mock.requests, SONGS_API)

describe("StreamerSongsPage · 正常", () => {
  it("h1 是主播名；页签高亮「歌单」；默认按演唱最多请求，不带空的搜索词", async () => {
    await renderSongs()

    expect(await screen.findByRole("heading", { level: 1, name: "夜航星" })).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    const tabs = screen.getByRole("tablist", { name: "主播页面" })
    expect(within(tabs).getByRole("tab", { name: "歌单" })).toHaveAttribute("aria-selected", "true")
    expect(within(tabs).getByRole("tab", { name: "场次" })).toHaveAttribute("aria-selected", "false")
    expect(screen.getByRole("link", { name: "返回主播名录" })).toHaveAttribute("href", "/streamers")

    expect(songRequests()[0].searchParams.get("streamer_uid")).toBe(UID)
    expect(songRequests()[0].searchParams.get("sort")).toBe("count")
    expect(songRequests()[0].searchParams.has("q")).toBe(false)
    await waitFor(() => expect(document.title).toBe("夜航星的歌单 · 万象台"))
  })

  it("每行显示歌名、歌手、语言、演唱次数与最近演唱时间；合计写总数", async () => {
    await renderSongs()

    const rows = await screen.findAllByRole("listitem")
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("夜曲")
    expect(rows[0]).toHaveTextContent("周杰伦")
    expect(rows[0]).toHaveTextContent("中文")
    expect(rows[0]).toHaveTextContent("演唱 12 次 · 5 场")
    // 最近演唱的时刻按北京时间；日期标签跟着「今天」变，只断言时刻
    expect(rows[0]).toHaveTextContent(/最近演唱 .+ 19:29/)
    // 没有语种的那首不画语言标签
    expect(rows[2]).toHaveTextContent("Lemon")
    expect(rows[2]).not.toHaveTextContent("语种")
    expect(screen.getByText("共 3 首")).toBeInTheDocument()
  })

  it("排序切换写进 URL 并体现在请求上；默认的「演唱最多」不占地址栏", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs()
    await screen.findByRole("heading", { level: 1, name: "夜航星" })

    await user.click(screen.getByRole("button", { name: "最近演唱" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "recent" }))
    await waitFor(() => expect(songRequests().at(-1)?.searchParams.get("sort")).toBe("recent"))
    expect(screen.getByRole("button", { name: "最近演唱" })).toHaveAttribute("aria-pressed", "true")

    await user.click(screen.getByRole("button", { name: "歌名" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "title" }))
    await waitFor(() => expect(songRequests().at(-1)?.searchParams.get("sort")).toBe("title"))

    await user.click(screen.getByRole("button", { name: "演唱最多" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    await waitFor(() => expect(songRequests().at(-1)?.searchParams.get("sort")).toBe("count"))
  })
})

describe("StreamerSongsPage · 搜索", () => {
  it("输入停顿后写进 URL 并体现在请求上", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs()
    await screen.findByRole("heading", { level: 1, name: "夜航星" })
    const before = songRequests().length

    await user.type(screen.getByRole("searchbox", { name: "搜索歌曲" }), "夜曲")

    await waitFor(() => expect(router.state.location.search).toEqual({ q: "夜曲" }))
    await waitFor(() => expect(songRequests().length).toBeGreaterThan(before))
    expect(songRequests().at(-1)?.searchParams.get("q")).toBe("夜曲")
    expect(screen.getByText("共 1 首")).toBeInTheDocument()
  })

  it("输入法组字期间不写 URL，上屏后再搜；回车立即搜", async () => {
    await renderSongs()
    await screen.findByRole("heading", { level: 1, name: "夜航星" })
    const input = screen.getByRole("searchbox", { name: "搜索歌曲" })
    input.focus()
    const queries = () => songRequests().map((url) => url.searchParams.get("q")).filter(Boolean)

    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: "ye" } })
    fireEvent.change(input, { target: { value: "夜" } })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(queries()).toEqual([])

    fireEvent.compositionEnd(input)
    fireEvent.change(input, { target: { value: "夜曲" } })
    await waitFor(() => expect(queries()).toEqual(["夜曲"]))
    expect(input).toHaveValue("夜曲")

    fireEvent.change(input, { target: { value: "夜曲 live" } })
    fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(queries().at(-1)).toBe("夜曲 live"))
  })

  it("清空搜索框立刻清掉 URL 上的搜索词", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs(`${PATH}?q=夜曲`)
    await screen.findByRole("heading", { level: 1, name: "夜航星" })
    expect(screen.getByRole("searchbox", { name: "搜索歌曲" })).toHaveValue("夜曲")

    await user.click(screen.getByRole("button", { name: "清除搜索" }))

    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(screen.getByText("共 3 首")).toBeInTheDocument()
  })

  it("没有搜索结果时说明并给清除关键词的出口", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs(`${PATH}?q=不存在`)

    expect(await screen.findByText("没有找到这样的歌")).toBeInTheDocument()
    expect(screen.getByText(/没有歌名或歌手里带「不存在」的歌/)).toBeInTheDocument()
    expect(screen.getByText("共 0 首")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "清除关键词" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(await screen.findByText("共 3 首")).toBeInTheDocument()
  })

  it("非法的搜索词、排序与歌曲 ID 在发请求前就被丢弃，地址栏也被整理干净", async () => {
    const { router } = await renderSongs(`${PATH}?q=${"x".repeat(101)}&sort=popular&song=not-a-uuid`)
    await screen.findByRole("heading", { level: 1, name: "夜航星" })

    // location.search 是校验后的结果重新写回地址栏的样子
    expect(router.state.location.search).toEqual({})
    await waitFor(() => expect(songRequests().length).toBeGreaterThan(0))
    expect(songRequests()[0].searchParams.has("q")).toBe(false)
    expect(songRequests()[0].searchParams.get("sort")).toBe("count")
    expect(screen.queryByRole("heading", { level: 2, name: "夜曲" })).not.toBeInTheDocument()
    expect(requestsTo(mock.requests, "/occurrences")).toHaveLength(0)
  })
})

describe("StreamerSongsPage · 加载更多与状态", () => {
  it("next_cursor 不为空时出现「加载更多」，带上游标请求下一页，到底后不再请求", async () => {
    const user = userEvent.setup()
    await renderSongs(PATH, [profileHandler(), songsHandler(SONGS, 2)])
    expect(await screen.findAllByRole("listitem")).toHaveLength(2)
    expect(songRequests()[0].searchParams.has("cursor")).toBe(false)

    await user.click(screen.getByRole("button", { name: "加载更多" }))

    expect(await screen.findAllByRole("listitem")).toHaveLength(3)
    await waitFor(() => expect(songRequests()).toHaveLength(2))
    expect(songRequests()[1].searchParams.get("cursor")).toBe("2")
    expect(screen.getByText("已经到底了")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "加载更多" })).not.toBeInTheDocument()
  })

  it("没有数据时说明这位主播还没有识别出的歌曲", async () => {
    await renderSongs(PATH, [profileHandler(), songsHandler([])])

    expect(await screen.findByText("这位主播还没有识别出的歌曲")).toBeInTheDocument()
    expect(screen.getByText("共 0 首")).toBeInTheDocument()
    expect(screen.getByText(/在列表里选一首歌/)).toBeInTheDocument()
  })

  it("取不到时说明原因并可重试，重试后恢复", async () => {
    let failing = true
    await renderSongs(PATH, [
      profileHandler(),
      http.get(API_PATH.songbookSongs, () => (failing ? responses.unavailable() : responses.ok({ items: SONGS, next_cursor: null, total: 3 }))),
    ])

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("归档服务暂时不可用")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }))

    expect(await screen.findByText("共 3 首")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("主播不存在时沿用「找不到这位主播」，给回名录的出口", async () => {
    await renderSongs(PATH, [http.get(API_PATH.streamerProfile, () => responses.notFound()), songsHandler()])

    expect(await screen.findByRole("heading", { level: 1, name: "找不到这位主播" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "回到主播名录" })).toHaveAttribute("href", "/streamers")
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })

  it("路径里的 UID 不合法时直接显示找不到，不请求接口", async () => {
    await renderSongs("/streamers/not-a-uid/songs")

    expect(await screen.findByRole("heading", { level: 1, name: "找不到这位主播" })).toBeInTheDocument()
    expect(mock.requests).toHaveLength(0)
  })
})

describe("StreamerSongsPage · 歌曲明细", () => {
  it("点一首歌写进 URL，请求单曲与演唱记录；每条是到场次对应时刻的链接", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs(PATH, [profileHandler(), songsHandler(), ...occurrenceHandlers()])
    await screen.findAllByRole("listitem")

    await user.click(screen.getByRole("button", { name: /晴天/ }))

    await waitFor(() => expect(router.state.location.search).toEqual({ song: librarySongId(2) }))
    expect(screen.getByRole("button", { name: /晴天/ })).toHaveAttribute("aria-pressed", "true")
  })

  it("深链 ?song= 展开明细：累计数字、在哪些场唱过、状态与链接", async () => {
    await renderSongs(`${PATH}?song=${librarySongId(1)}`, [profileHandler(), songsHandler(), ...occurrenceHandlers()])

    const detail = await screen.findByRole("complementary", { name: "歌曲明细" })
    expect(await within(detail).findByRole("heading", { level: 2, name: "夜曲" })).toBeInTheDocument()
    expect(within(detail).getByText("周杰伦")).toBeInTheDocument()
    expect(within(detail).getByText("12")).toBeInTheDocument()
    expect(within(detail).getByText("累计演唱")).toBeInTheDocument()
    expect(within(detail).getByText("5")).toBeInTheDocument()
    expect(within(detail).getByText("覆盖场次")).toBeInTheDocument()
    expect(within(detail).getByText("首次演唱")).toBeInTheDocument()
    expect(within(detail).getByText("最近演唱")).toBeInTheDocument()

    expect(requestsTo(mock.requests, `/api/v1/songbook/songs/${librarySongId(1)}`)).toHaveLength(1)
    expect(requestsTo(mock.requests, `/songs/${librarySongId(1)}/occurrences`)).toHaveLength(1)

    const rows = within(detail).getAllByRole("listitem")
    expect(rows).toHaveLength(2)
    // 第一条：12-13 那一场，开播 42 分 17 秒后
    expect(rows[0]).toHaveTextContent("周末歌回：点歌、聊天，还有没写完的编曲")
    expect(rows[0]).toHaveTextContent("开播后 42 分钟")
    expect(rows[0]).toHaveTextContent("北京时间 19:29:23")
    expect(within(rows[0]).getByText("已确认")).toBeInTheDocument()
    expect(rows[0].querySelector("a")).toHaveAttribute(
      "href", `/sessions/${sessionId(1)}?at=${OCCURRENCES[0].start_ms}`,
    )
    // 第二条：12-06 那一场
    expect(rows[1]).toHaveTextContent("周三杂谈")
    expect(rows[1]).toHaveTextContent("开播后 1 小时 10 分")
    expect(within(rows[1]).getByText("自动识别")).toBeInTheDocument()
    expect(rows[1].querySelector("a")).toHaveAttribute(
      "href", `/sessions/${sessionId(101)}?at=${OCCURRENCES[1].start_ms}`,
    )

    const open = within(detail).getByRole("link", { name: "打开场次详情" })
    expect(open).toHaveAttribute("href", `/sessions/${sessionId(1)}?at=${OCCURRENCES[0].start_ms}`)
    // 一页只有一个 h1：明细的标题是 h2、h3
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })

  it("再点一次选中的歌会收起明细", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs(`${PATH}?song=${librarySongId(1)}`, [
      profileHandler(), songsHandler(), ...occurrenceHandlers(),
    ])
    await screen.findByRole("complementary", { name: "歌曲明细" })

    await user.click(screen.getByRole("button", { name: /夜曲/ }))

    await waitFor(() => expect(router.state.location.search).toEqual({}))
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "歌曲明细" })).toBeInTheDocument())
    expect(screen.queryByRole("heading", { level: 2, name: "夜曲" })).not.toBeInTheDocument()
  })

  it("选中的歌不在曲库里时说明找不到", async () => {
    const unknown = "ffffffff-ffff-4fff-8fff-ffffffffffff"
    await renderSongs(`${PATH}?song=${unknown}`, [
      profileHandler(), songsHandler(),
      http.get(API_PATH.songbookSong, () => responses.notFound("unknown song")),
      http.get(API_PATH.songbookOccurrences, () => responses.ok({ items: [], next_cursor: null })),
    ])

    expect(await screen.findByText("找不到这首歌")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("演唱记录取不到时在卡片里说明并可重试", async () => {
    let failing = true
    await renderSongs(`${PATH}?song=${librarySongId(1)}`, [
      profileHandler(), songsHandler(),
      http.get(API_PATH.songbookSong, () => responses.ok(songDetail(SONGS[0]))),
      http.get(API_PATH.songbookOccurrences, () => (failing ? responses.unavailable() : responses.ok({ items: OCCURRENCES, next_cursor: null }))),
    ])
    const detail = await screen.findByRole("complementary", { name: "歌曲明细" })

    const alert = await within(detail).findByRole("alert")
    expect(alert).toHaveTextContent("演唱记录没能取回来")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }))
    expect(await within(detail).findByText("周三杂谈")).toBeInTheDocument()
  })
})

describe("StreamerSongsPage · 会唱歌单", () => {
  it("有会唱歌单时默认展示会唱歌单，支持标签筛选、查看历史演唱与切回演唱记录", async () => {
    const user = userEvent.setup()
    await renderSongs(PATH, [
      profileHandler(),
      songsHandler(),
      ...occurrenceHandlers(),
      http.get(API_PATH.streamerRepertoire, () =>
        responses.ok({
          streamer_uid: UID,
          total: 2,
          tags: ["华语", "原创"],
          languages: ["zh"],
          updated_at_ms: OCCURRENCES[0].live_start_ms,
          items: [
            {
              id: "30000000-0000-4000-8000-000000000001",
              streamer_uid: UID,
              library_song_id: librarySongId(1),
              title: "夜曲",
              artist: "周杰伦",
              language: "zh",
              tags: ["华语"],
              remark: "原调可唱",
              clip_url: "https://www.bilibili.com/video/BV1xx411c7mD",
              featured: true,
              source: "recognized",
              sing_count: 12,
              session_count: 5,
              first_sung_at_ms: OCCURRENCES[1].live_start_ms,
              last_sung_at_ms: OCCURRENCES[0].live_start_ms,
              created_at_ms: OCCURRENCES[0].live_start_ms,
              updated_at_ms: OCCURRENCES[0].live_start_ms,
            },
            {
              id: "30000000-0000-4000-8000-000000000002",
              streamer_uid: UID,
              library_song_id: null,
              title: "独家新歌",
              artist: "原创歌手",
              language: "zh",
              tags: ["原创"],
              remark: "仅限舰长点歌",
              clip_url: null,
              featured: false,
              source: "manual",
              sing_count: 0,
              session_count: 0,
              first_sung_at_ms: null,
              last_sung_at_ms: null,
              created_at_ms: OCCURRENCES[0].live_start_ms,
              updated_at_ms: OCCURRENCES[0].live_start_ms,
            },
          ],
        }),
      ),
    ])

    expect(await screen.findByRole("heading", { level: 2, name: "会唱歌单" })).toBeInTheDocument()
    expect(screen.getByText("独家新歌")).toBeInTheDocument()
    expect(screen.getByText("暂未识别到演唱记录")).toBeInTheDocument()

    // 点击已关联曲库歌曲，拉取该主播的历史演唱记录
    await user.click(screen.getByRole("button", { name: /夜曲/ }))
    const detail = screen.getByRole("complementary", { name: "歌曲明细" })
    expect(await within(detail).findByText(OCCURRENCES[0].session_title)).toBeInTheDocument()
    const occReq = requestsTo(mock.requests, "/occurrences").at(-1)
    expect(occReq?.searchParams.get("streamer_uid")).toBe(UID)

    // 标签筛选
    const tagGroup = screen.getByRole("group", { name: "标签筛选" })
    await user.click(within(tagGroup).getByRole("button", { name: "原创" }))
    expect(screen.getByText("独家新歌")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /夜曲/ })).not.toBeInTheDocument()

    // 切回演唱记录视图
    const viewGroup = screen.getByRole("group", { name: "歌单视图" })
    await user.click(within(viewGroup).getByRole("button", { name: "演唱记录" }))
    expect(await screen.findByRole("heading", { level: 2, name: "演唱过的歌曲" })).toBeInTheDocument()
  })
})
