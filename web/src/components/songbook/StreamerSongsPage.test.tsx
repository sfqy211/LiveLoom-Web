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
import type { RepertoireSong } from "@/lib/api"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

const UID = STREAMERS[0].streamer_uid
const PATH = `/streamers/${UID}/songs`

const profileHandler = () =>
  http.get(API_PATH.streamerProfile, ({ request }) => {
    const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
    return responses.ok(streamerProfileFixture(STREAMERS[0], days))
  })

function songsHandler(list = SONGS, pageSize = list.length): RequestHandler {
  return http.get(API_PATH.songbookSongs, ({ request }) => {
    const params = new URL(request.url).searchParams
    const start = Number(params.get("cursor") ?? 0)
    const items = list.slice(start, start + pageSize)
    return responses.ok({
      items,
      next_cursor: start + pageSize < list.length ? String(start + pageSize) : null,
      total: list.length,
    })
  })
}

function repertoireHandler(items: RepertoireSong[]): RequestHandler {
  const tags = Array.from(new Set(items.flatMap((i) => i.tags)))
  const languages = Array.from(new Set(items.map((i) => i.language).filter((l): l is string => Boolean(l))))
  return http.get(API_PATH.streamerRepertoire, () =>
    responses.ok({
      streamer_uid: UID,
      total: items.length,
      tags,
      languages,
      updated_at_ms: items[0]?.updated_at_ms ?? null,
      items,
    }),
  )
}

function songDetail(song: (typeof SONGS)[number]) {
  const { streamers, ...detail } = song
  void streamers
  return detail
}

const occurrenceHandlers = (): RequestHandler[] => [
  http.get(API_PATH.songbookSong, ({ request }) => {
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

const REPERTOIRE_ITEMS: RepertoireSong[] = [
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
]

async function renderSongs(
  entry = PATH,
  handlers: RequestHandler[] = [profileHandler(), songsHandler(), ...occurrenceHandlers()],
) {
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

describe("StreamerSongsPage · 极简合并歌单", () => {
  it("合并会唱歌单与演唱记录并去重；不展示切换页签和常驻右侧历史栏", async () => {
    await renderSongs(PATH, [
      profileHandler(),
      repertoireHandler(REPERTOIRE_ITEMS),
      songsHandler(),
      ...occurrenceHandlers(),
    ])

    expect(await screen.findByRole("heading", { level: 1, name: "夜航星" })).toBeInTheDocument()
    const tabs = screen.getByRole("tablist", { name: "主播页面" })
    expect(within(tabs).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["场次", "歌单"])
    expect(within(tabs).getByRole("tab", { name: "歌单" })).toHaveAttribute("aria-selected", "true")

    // 不再有「会唱歌单 / 演唱记录」切换和常驻右侧栏
    expect(screen.queryByRole("group", { name: "歌单视图" })).not.toBeInTheDocument()
    expect(screen.queryByRole("complementary", { name: "歌曲明细" })).not.toBeInTheDocument()
    expect(screen.queryByText("在哪些场唱过")).not.toBeInTheDocument()

    // 2 首会唱歌单 + 2 首未在歌单中的识别歌曲（《夜曲》已去重）= 4 首
    await waitFor(() => expect(screen.getByText("共 4 首")).toBeInTheDocument())
    expect(screen.getByText("独家新歌")).toBeInTheDocument()
    expect(screen.getByText("晴天")).toBeInTheDocument()
    expect(screen.getByText("Lemon")).toBeInTheDocument()
    expect(screen.getByText("唱过 12 次")).toBeInTheDocument()
    expect(screen.getByText("暂无记录")).toBeInTheDocument()
    // 点击前不预拉取历史演唱记录
    expect(requestsTo(mock.requests, "/occurrences")).toHaveLength(0)
  })

  it("支持搜索、标签筛选与排序切换", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs(PATH, [
      profileHandler(),
      repertoireHandler(REPERTOIRE_ITEMS),
      songsHandler(),
      ...occurrenceHandlers(),
    ])
    await waitFor(() => expect(screen.getByText("共 4 首")).toBeInTheDocument())

    // 排序写进 URL
    await user.click(screen.getByRole("button", { name: "歌名" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ sort: "title" }))
    await user.click(screen.getByRole("button", { name: "推荐" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))

    // 标签筛选
    const tagGroup = screen.getByRole("group", { name: "标签筛选" })
    await user.click(within(tagGroup).getByRole("button", { name: "原创" }))
    expect(screen.getByText("共 1 首")).toBeInTheDocument()
    expect(screen.getByText("独家新歌")).toBeInTheDocument()
    expect(screen.queryByText("晴天")).not.toBeInTheDocument()

    await user.click(within(tagGroup).getByRole("button", { name: "全部" }))
    expect(screen.getByText("共 4 首")).toBeInTheDocument()

    // 搜索
    await user.type(screen.getByRole("searchbox", { name: "搜索歌曲" }), "晴天")
    await waitFor(() => expect(screen.getByText("共 1 首")).toBeInTheDocument())
    expect(screen.getByText("晴天")).toBeInTheDocument()
  })

  it("点击已唱歌曲弹窗展示统计、歌切与该主播历史演唱记录；关闭后清除 URL", async () => {
    const user = userEvent.setup()
    const { router } = await renderSongs(PATH, [
      profileHandler(),
      repertoireHandler(REPERTOIRE_ITEMS),
      songsHandler(),
      ...occurrenceHandlers(),
    ])
    await waitFor(() => expect(screen.getByText("共 4 首")).toBeInTheDocument())

    await user.click(screen.getByRole("button", { name: /夜曲/ }))
    await waitFor(() => expect(router.state.location.search).toEqual({ song: librarySongId(1) }))

    const dialog = await screen.findByRole("dialog", { name: /夜曲/ })
    expect(await within(dialog).findByText(OCCURRENCES[0].session_title)).toBeInTheDocument()
    expect(within(dialog).getByRole("link", { name: "观看歌切" })).toHaveAttribute(
      "href",
      "https://www.bilibili.com/video/BV1xx411c7mD",
    )
    expect(within(dialog).getByRole("link", { name: "跳到最近一次" })).toHaveAttribute(
      "href",
      expect.stringContaining(`/sessions/${sessionId(1)}?at=`),
    )
    const occReq = requestsTo(mock.requests, "/occurrences").at(-1)
    expect(occReq?.searchParams.get("streamer_uid")).toBe(UID)

    await user.click(within(dialog).getByRole("button", { name: "关闭" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(router.state.location.search).toEqual({})
  })

  it("点击未唱过的歌单曲目弹窗展示备注与暂无记录，不请求 occurrences", async () => {
    const user = userEvent.setup()
    await renderSongs(PATH, [
      profileHandler(),
      repertoireHandler(REPERTOIRE_ITEMS),
      songsHandler(),
      ...occurrenceHandlers(),
    ])
    await waitFor(() => expect(screen.getByText("共 4 首")).toBeInTheDocument())

    await user.click(screen.getByRole("button", { name: /独家新歌/ }))
    const dialog = await screen.findByRole("dialog", { name: /独家新歌/ })
    expect(within(dialog).getByText("仅限舰长点歌")).toBeInTheDocument()
    expect(within(dialog).getByText("暂未在历史直播中识别到这首歌的演唱记录。")).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/occurrences")).toHaveLength(0)
  })

  it("深链 ?song= 找不到时弹窗说明找不到这首歌", async () => {
    const unknown = librarySongId(999)
    await renderSongs(`${PATH}?song=${unknown}`, [
      profileHandler(),
      songsHandler(),
      http.get(API_PATH.songbookSong, () => responses.notFound("unknown song")),
      http.get(API_PATH.songbookOccurrences, () => responses.ok({ items: [], next_cursor: null })),
    ])

    const dialog = await screen.findByRole("dialog", { name: "找不到这首歌" })
    expect(within(dialog).getByText("它可能已从歌单或曲库里移除。")).toBeInTheDocument()
  })

  it("无歌单与无演唱数据时显示空态", async () => {
    await renderSongs(PATH, [profileHandler(), songsHandler([])])
    expect(await screen.findByText("这位主播还没有歌单数据")).toBeInTheDocument()
    expect(screen.getByText("共 0 首")).toBeInTheDocument()
  })

  it("两个接口都失败时说明原因并可重试", async () => {
    let failing = true
    await renderSongs(PATH, [
      profileHandler(),
      http.get(API_PATH.streamerRepertoire, () =>
        failing
          ? responses.unavailable()
          : responses.ok({ streamer_uid: UID, total: 0, tags: [], languages: [], updated_at_ms: null, items: [] }),
      ),
      http.get(API_PATH.songbookSongs, () =>
        failing ? responses.unavailable() : responses.ok({ items: SONGS, next_cursor: null, total: SONGS.length }),
      ),
    ])

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("归档服务暂时不可用")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }))
    expect(await screen.findByText("共 3 首")).toBeInTheDocument()
  })

  it("主播不存在时显示找不到这位主播", async () => {
    await renderSongs(PATH, [http.get(API_PATH.streamerProfile, () => responses.notFound()), songsHandler()])
    expect(await screen.findByRole("heading", { level: 1, name: "找不到这位主播" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "回到主播名录" })).toHaveAttribute("href", "/streamers")
  })

  it("非法 UID 直接提示不发请求", async () => {
    await renderSongs("/streamers/not-a-uid/songs")
    expect(await screen.findByRole("heading", { level: 1, name: "找不到这位主播" })).toBeInTheDocument()
    expect(mock.requests.filter((url) => url.pathname !== "/api/v1/ping" && url.pathname !== "/api/v1/announcements")).toHaveLength(0)
  })

  it("按后台配置的分页模式与每页数量分页展示，搜索后回到第 1 页", async () => {
    const user = userEvent.setup()
    const twelve: RepertoireSong[] = Array.from({ length: 12 }, (_, i) => ({
      id: `30000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
      streamer_uid: UID,
      library_song_id: null,
      title: `测试歌曲${String(i + 1).padStart(2, "0")}`,
      artist: "测试歌手",
      language: "zh",
      tags: [],
      remark: "",
      clip_url: null,
      featured: false,
      source: "manual",
      sing_count: 0,
      session_count: 0,
      first_sung_at_ms: null,
      last_sung_at_ms: null,
      created_at_ms: OCCURRENCES[0].live_start_ms,
      updated_at_ms: OCCURRENCES[0].live_start_ms - i * 1000,
    }))
    const { router } = await renderSongs(PATH, [
      profileHandler(),
      songsHandler([]),
      http.get(API_PATH.streamerRepertoire, () =>
        responses.ok({
          streamer_uid: UID,
          total: twelve.length,
          tags: [],
          languages: ["zh"],
          updated_at_ms: OCCURRENCES[0].live_start_ms,
          settings: { display_mode: "paginated", page_size: 10 },
          items: twelve,
        }),
      ),
    ])

    await waitFor(() => expect(screen.getByText("共 12 首")).toBeInTheDocument())
    expect(screen.getAllByRole("listitem")).toHaveLength(10)
    expect(screen.getByText("第 1 / 2 页（每页 10 首）")).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "下一页" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ page: "2" }))
    expect(screen.getAllByRole("listitem")).toHaveLength(2)
    expect(screen.getByText("第 2 / 2 页（每页 10 首）")).toBeInTheDocument()

    await user.type(screen.getByRole("searchbox", { name: "搜索歌曲" }), "测试歌曲01")
    await waitFor(() => expect(router.state.location.search).toEqual({ q: "测试歌曲01" }))
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
  })
})
