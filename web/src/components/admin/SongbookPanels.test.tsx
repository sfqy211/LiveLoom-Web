import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http, type JsonBodyType, type RequestHandler } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { signedIn, API_PATH, createApiMock, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, taxonomyFixture } from "@/test/fixtures/api-overview"
import {
  IDENTIFICATIONS, librarySongId, librarySongsFixture, lookupFixture, rescanFixture,
  REVIEW_WITHOUT_CANDIDATE, reviewItemsFixture, songId, statsFixture,
} from "@/test/fixtures/api-songbook"
import { sessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

/** 用来敲进歌词框的文本：避开方括号和花括号，user-event 会把它们当成按键描述。 */
const LYRICS = "一群嗜血的蚂蚁 被腐肉所吸引\n我面无表情 看孤独的风景"

interface Options {
  role?: "contributor" | "admin" | "super_admin"
  handlers?: RequestHandler[]
}

/** 登录后打开管理面板。默认给齐曲库与复核用到的接口，额外的 handler 排在前面优先匹配。 */
async function renderAdmin(options: Options = {}) {
  mock.reset(
    ...(options.handlers ?? []),
    http.get(API_PATH.adminMe, () => responses.ok({
      ...signedIn, account: { ...signedIn.account, role: options.role ?? "super_admin" },
    })),
    http.get(API_PATH.adminSongbookStats, () => responses.ok(statsFixture())),
    http.get(API_PATH.adminSongbookSongs, ({ request }) => {
      const params = new URL(request.url).searchParams
      const q = params.get("q")?.trim()
      const items = librarySongsFixture().filter((song) =>
        (params.get("include_disabled") === "true" || !song.disabled)
        && (!q || song.title.includes(q) || song.artist.includes(q)))
      return responses.ok({ items, next_cursor: null })
    }),
    http.get(API_PATH.adminSongbookReviews, () => responses.ok({ items: reviewItemsFixture(), next_cursor: null })),
    http.put(API_PATH.adminSongbookMatch, async ({ request }) => {
      const body = await request.json() as { action: string }
      return responses.ok({
        affected_song_ids: [songId(1)],
        identification: body.action === "reject" ? IDENTIFICATIONS.rejected
          : body.action === "reset" ? IDENTIFICATIONS.pending : IDENTIFICATIONS.confirmed,
      })
    }),
    http.post(API_PATH.adminSongbookRescan, () => responses.ok(rescanFixture())),
    http.get(API_PATH.adminStreamers, ({ request }) => {
      const q = new URL(request.url).searchParams.get("q")
      return responses.ok({ streamers: STREAMERS.filter((s) => !q || s.streamer_name.includes(q) || s.streamer_uid === q) })
    }),
    http.get(API_PATH.streamerTaxonomy, () => responses.ok(taxonomyFixture())),
    http.get(API_PATH.adminSessions, ({ request }) => {
      const uid = new URL(request.url).searchParams.get("uid")
      const rows = sessions.filter((session) => !uid || session.streamer_uid === uid)
      return responses.ok({ sessions: rows, total: rows.length, withdrawn: 0 })
    }),
  )
  const queryClient = newQueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/admin"] }),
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
}

/** 拦下某个接口上的全部请求并记录下来，统一回给定的 body。 */
function recorder(path: string, body: JsonBodyType) {
  const calls: Array<{ method: string; path: string; body: unknown }> = []
  const handler = http.all(path, async ({ request }) => {
    calls.push({ method: request.method, path: new URL(request.url).pathname, body: request.headers.get("content-type") ? await request.json() : null })
    return responses.ok(body)
  })
  return { calls, handler }
}

const MATCH_OK = { affected_song_ids: [songId(1)], identification: IDENTIFICATIONS.confirmed }
const LIBRARY_SONG = librarySongsFixture()[0]
const songListRequests = () => mock.requests.filter((url) => url.pathname === "/api/v1/admin/songbook/songs")
const reviewRequests = () => mock.requests.filter((url) => url.pathname === "/api/v1/admin/songbook/reviews")
const statRequests = () => mock.requests.filter((url) => url.pathname === "/api/v1/admin/songbook/stats")

const openLibrary = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: "曲库" }))
  await screen.findByRole("heading", { level: 2, name: "曲库" })
}

const openReviews = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole("button", { name: /夜航星/ }))
  await user.click(await screen.findByRole("button", { name: "演唱识别" }))
  await screen.findByRole("heading", { level: 2, name: "演唱识别" })
}

describe("管理面板 · 页签", () => {
  it("顶层保留共享「曲库」，不平铺「演唱识别」与「主播歌单」；进入主播工作区后可见主播级页签", async () => {
    const user = userEvent.setup()
    await renderAdmin({ role: "admin" })
    const topNav = await screen.findByRole("navigation", { name: "账号导航" })
    expect(within(topNav).getByRole("button", { name: "主播管理" })).toHaveAttribute("aria-pressed", "true")
    expect(within(topNav).getByRole("button", { name: "曲库" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.queryByRole("button", { name: "演唱识别" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "主播歌单" })).not.toBeInTheDocument()

    await user.click(await screen.findByRole("button", { name: /夜航星/ }))
    const nav = await screen.findByRole("group", { name: "主播内容导航" })
    expect(within(nav).queryByRole("button", { name: "曲库" })).not.toBeInTheDocument()
    expect(within(nav).getByRole("button", { name: "演唱识别" })).toBeInTheDocument()
    expect(within(nav).getByRole("button", { name: "歌单" })).toBeInTheDocument()

    await user.click(within(nav).getByRole("button", { name: "演唱识别" }))
    await waitFor(() =>
      expect(reviewRequests().at(-1)?.searchParams.get("streamer_uid")).toBe(STREAMERS[0].streamer_uid),
    )
    expect(screen.queryByLabelText("主播 UID")).not.toBeInTheDocument()
  })

  it("贡献者不显示这两个页签，也不请求曲库接口", async () => {
    await renderAdmin({ role: "contributor" })
    expect(await screen.findByRole("button", { name: "我的提交" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "曲库" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "演唱识别" })).not.toBeInTheDocument()
    expect(mock.requests.filter((url) => url.pathname.includes("/admin/songbook"))).toHaveLength(0)
  })
})

describe("曲库面板", () => {
  it("顶部是统计，列表显示歌名、歌手、来源、匹配统计、更新时间；已停用的默认不显示", async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await openLibrary(user)

    const stats = await screen.findByRole("region", { name: "曲库与识别统计" })
    expect(within(stats).getByText("128")).toBeInTheDocument()
    expect(within(stats).getByText("已停用 4")).toBeInTheDocument()
    expect(within(stats).getByText("23")).toBeInTheDocument()
    expect(within(stats).getByText("识别 worker 运行中")).toBeInTheDocument()

    const rows = await screen.findAllByRole("listitem")
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent("夜曲")
    expect(rows[0]).toHaveTextContent("周杰伦")
    expect(rows[0]).toHaveTextContent("来源 LRCLIB")
    expect(rows[0]).toHaveTextContent("匹配 12 次 · 自动 10 · 已确认 2 · 待确认 0")
    expect(rows[0]).toHaveTextContent("2026-12-10 12:30")
    expect(rows[0]).toHaveTextContent("别名：夜曲（Live）、Ye Qu")

    await user.click(screen.getByRole("button", { name: "显示已停用" }))
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2))
    expect(screen.getByText("已停用", { selector: "span" })).toBeInTheDocument()
    await waitFor(() => expect(songListRequests().at(-1)?.searchParams.get("include_disabled")).toBe("true"))
  })

  it("搜索框停顿后按关键词请求", async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await openLibrary(user)
    await screen.findByRole("listitem")

    await user.type(screen.getByRole("searchbox", { name: "搜索曲库" }), "不存在")

    await waitFor(() => expect(screen.getByText("没有找到这样的歌")).toBeInTheDocument())
    expect(mock.requests.filter((url) => url.pathname === "/api/v1/admin/songbook/songs").at(-1)?.searchParams.get("q")).toBe("不存在")
  })

  it("添加歌曲：提交的 body 只带填了的字段，成功后关闭对话框并刷新列表", async () => {
    const user = userEvent.setup()
    const creates: Array<{ method: string; path: string; body: unknown }> = []
    await renderAdmin({ handlers: [
      http.post(API_PATH.adminSongbookSongs, async ({ request }) => {
        creates.push({ method: request.method, path: new URL(request.url).pathname, body: await request.json() })
        return HttpResponse.json(LIBRARY_SONG, { status: 201 })
      }),
    ] })
    await openLibrary(user)
    await screen.findByRole("listitem")
    const listCalls = () => songListRequests().filter((url) => url.search === "").length

    await user.click(screen.getByRole("button", { name: "添加歌曲" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("添加歌曲")
    await user.type(within(dialog).getByRole("textbox", { name: "歌名" }), " 夜曲 ")
    await user.type(within(dialog).getByRole("textbox", { name: "歌手" }), "周杰伦")
    await user.type(within(dialog).getByRole("textbox", { name: "语种" }), "zh")
    await user.type(within(dialog).getByRole("textbox", { name: "别名" }), "夜曲（Live）\nYe Qu\n")
    await user.type(within(dialog).getByRole("textbox", { name: "歌词" }), LYRICS)
    const before = listCalls()
    await user.click(within(dialog).getByRole("button", { name: "确认添加" }))

    await waitFor(() => expect(creates).toHaveLength(1))
    expect(creates[0].method).toBe("POST")
    expect(creates[0].path).toBe("/api/v1/admin/songbook/songs")
    expect(creates[0].body).toEqual({
      title: "夜曲", artist: "周杰伦", language: "zh", lyrics: LYRICS, aliases: ["夜曲（Live）", "Ye Qu"], source: "manual",
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before))
  })

  it("预校验拦住不合要求的表单：歌名必填、歌词至少 20 字、别名太多", async () => {
    const user = userEvent.setup()
    let posts = 0
    await renderAdmin({ handlers: [
      http.post(API_PATH.adminSongbookSongs, () => {
        posts += 1
        return HttpResponse.json(LIBRARY_SONG, { status: 201 })
      }),
    ] })
    await openLibrary(user)
    await user.click(screen.getByRole("button", { name: "添加歌曲" }))
    const dialog = await screen.findByRole("dialog")

    await user.click(within(dialog).getByRole("button", { name: "确认添加" }))
    expect(await within(dialog).findByText("请填写歌名。")).toBeInTheDocument()
    expect(within(dialog).getByText(/歌词至少 20 个字符/)).toBeInTheDocument()

    await user.type(within(dialog).getByRole("textbox", { name: "歌名" }), "夜曲")
    await user.type(within(dialog).getByRole("textbox", { name: "歌词" }), "太短的歌词")
    await user.type(within(dialog).getByRole("textbox", { name: "别名" }), Array.from({ length: 21 }, (_, i) => `别名${i + 1}`).join("\n"))
    await user.click(within(dialog).getByRole("button", { name: "确认添加" }))
    expect(within(dialog).queryByText("请填写歌名。")).not.toBeInTheDocument()
    expect(within(dialog).getByText(/歌词至少 20 个字符/)).toBeInTheDocument()
    expect(within(dialog).getByText("别名最多 20 个。")).toBeInTheDocument()
    expect(posts).toBe(0)
  })

  it("搜索歌词：候选渲染出来，选中后填进表单并带上来源提交", async () => {
    const user = userEvent.setup()
    const lookups: unknown[] = []
    const created: unknown[] = []
    await renderAdmin({ handlers: [
      http.post(API_PATH.adminSongbookLookup, async ({ request }) => {
        lookups.push(await request.json())
        return responses.ok(lookupFixture())
      }),
      http.post(API_PATH.adminSongbookSongs, async ({ request }) => {
        created.push(await request.json())
        return HttpResponse.json(librarySongsFixture()[0], { status: 201 })
      }),
    ] })
    await openLibrary(user)
    await user.click(screen.getByRole("button", { name: "添加歌曲" }))
    const dialog = await screen.findByRole("dialog")

    await user.type(within(dialog).getByRole("textbox", { name: "歌名" }), "夜曲")
    await user.click(within(dialog).getByRole("button", { name: "搜索歌词" }))

    await waitFor(() => expect(lookups).toEqual([{ provider: "lrclib", title: "夜曲" }]))
    const candidates = await within(dialog).findByRole("list", { name: "歌词候选" })
    const options = within(candidates).getAllByRole("listitem")
    expect(options).toHaveLength(2)
    expect(options[0]).toHaveTextContent("夜曲 · 周杰伦 · 《十一月的萧邦》")
    expect(options[1]).toHaveTextContent("夜曲 (Live) · 周杰伦")

    await user.click(within(options[0]).getByRole("button"))
    expect(within(options[0]).getByRole("button")).toHaveAttribute("aria-pressed", "true")
    expect(within(dialog).getByRole("textbox", { name: "歌手" })).toHaveValue("周杰伦")
    expect(within(dialog).getByRole("textbox", { name: "语种" })).toHaveValue("zh")
    expect(within(dialog).getByRole("textbox", { name: "歌词" })).toHaveValue(lookupFixture().candidates[0].lyrics)

    await user.click(within(dialog).getByRole("button", { name: "确认添加" }))
    await waitFor(() => expect(created).toHaveLength(1))
    expect(created[0]).toEqual({
      title: "夜曲", artist: "周杰伦", language: "zh", lyrics: lookupFixture().candidates[0].lyrics,
      source: "lrclib", source_key: "lrclib:8123",
    })
  })

  it("歌词源不可用（502）时说明原因，仍可以直接粘贴歌词", async () => {
    const user = userEvent.setup()
    await renderAdmin({ handlers: [
      http.post(API_PATH.adminSongbookLookup, () => HttpResponse.json({ error: "lyric provider unavailable" }, { status: 502 })),
    ] })
    await openLibrary(user)
    await user.click(screen.getByRole("button", { name: "添加歌曲" }))
    const dialog = await screen.findByRole("dialog")

    await user.type(within(dialog).getByRole("textbox", { name: "歌名" }), "夜曲")
    await user.click(within(dialog).getByRole("button", { name: "搜索歌词" }))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("歌词源暂时不可用")
    expect(within(dialog).getByRole("textbox", { name: "歌词" })).toHaveValue("")
  })

  it("重复添加（409）显示「曲库里已有这首歌」", async () => {
    const user = userEvent.setup()
    await renderAdmin({ handlers: [
      http.post(API_PATH.adminSongbookSongs, () => HttpResponse.json({ error: "song already exists" }, { status: 409 })),
    ] })
    await openLibrary(user)
    await user.click(screen.getByRole("button", { name: "添加歌曲" }))
    const dialog = await screen.findByRole("dialog")

    await user.type(within(dialog).getByRole("textbox", { name: "歌名" }), "夜曲")
    await user.type(within(dialog).getByRole("textbox", { name: "歌词" }), LYRICS)
    await user.click(within(dialog).getByRole("button", { name: "确认添加" }))

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("曲库里已有这首歌")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("编辑对话框带出原值，PATCH 只带表单里的字段", async () => {
    const user = userEvent.setup()
    const patches = recorder(API_PATH.adminSongbookSong, LIBRARY_SONG)
    await renderAdmin({ handlers: [patches.handler] })
    await openLibrary(user)
    const row = (await screen.findAllByRole("listitem"))[0]
    await user.click(within(row).getByRole("button", { name: "编辑" }))

    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("编辑《夜曲》")
    const artist = within(dialog).getByRole("textbox", { name: "歌手" })
    expect(artist).toHaveValue("周杰伦")
    expect(within(dialog).getByRole("textbox", { name: "别名" })).toHaveValue("夜曲（Live）\nYe Qu")
    expect(within(dialog).getByRole("textbox", { name: "歌词" })).toHaveValue(LIBRARY_SONG.lyrics)

    await user.clear(artist)
    await user.type(artist, "周杰伦（现场）")
    await user.click(within(dialog).getByRole("button", { name: "保存修改" }))

    await waitFor(() => expect(patches.calls).toHaveLength(1))
    expect(patches.calls[0].method).toBe("PATCH")
    expect(patches.calls[0].path).toBe(`/api/v1/admin/songbook/songs/${librarySongId(1)}`)
    expect(patches.calls[0].body).toEqual({
      title: "夜曲", artist: "周杰伦（现场）", language: "zh", lyrics: LIBRARY_SONG.lyrics, aliases: ["夜曲（Live）", "Ye Qu"],
    })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("删除要二次确认，确认后发 DELETE", async () => {
    const user = userEvent.setup()
    const deletes = recorder(API_PATH.adminSongbookSong, {})
    await renderAdmin({ handlers: [deletes.handler] })
    await openLibrary(user)
    const row = (await screen.findAllByRole("listitem"))[0]

    await user.click(within(row).getByRole("button", { name: "删除" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("确定删除《夜曲》？")
    await user.click(within(dialog).getByRole("button", { name: "取消" }))
    expect(deletes.calls).toHaveLength(0)

    await user.click(within(row).getByRole("button", { name: "删除" }))
    await user.click(await within(screen.getByRole("dialog")).findByRole("button", { name: "确认删除" }))
    await waitFor(() => expect(deletes.calls).toHaveLength(1))
    expect(deletes.calls[0].method).toBe("DELETE")
    expect(deletes.calls[0].path).toBe(`/api/v1/admin/songbook/songs/${librarySongId(1)}`)
  })

  it("停用 / 启用走 PATCH，只带 disabled", async () => {
    const user = userEvent.setup()
    const patches = recorder(API_PATH.adminSongbookSong, { ...LIBRARY_SONG, disabled: true })
    await renderAdmin({ handlers: [patches.handler] })
    await openLibrary(user)
    const row = (await screen.findAllByRole("listitem"))[0]

    await user.click(within(row).getByRole("button", { name: "停用" }))

    await waitFor(() => expect(patches.calls).toHaveLength(1))
    expect(patches.calls[0].body).toEqual({ disabled: true })
    expect(patches.calls[0].path).toBe(`/api/v1/admin/songbook/songs/${librarySongId(1)}`)
  })
})

describe("演唱识别面板", () => {
  const START = sessions[0].live_start_ms + 60 * 60_000

  it("统计条含待确认；默认按待确认请求；卡片显示场次链接、时间、报幕、候选与操作", async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await openReviews(user)

    expect(within(await screen.findByRole("region", { name: "曲库与识别统计" })).getByText("待确认")).toBeInTheDocument()
    await waitFor(() => expect(mock.requests.filter((url) => url.pathname === "/api/v1/admin/songbook/reviews").at(-1)?.searchParams.get("status")).toBe("review"))

    const card = await screen.findByRole("article")
    const link = within(card).getByRole("link", { name: sessions[0].title })
    expect(link).toHaveAttribute("href", `/sessions/${sessions[0].session_id}?at=${START}`)
    expect(card).toHaveTextContent("夜航星")
    expect(card).toHaveTextContent(/12月13日 周日 19:47:06/)
    expect(card).toHaveTextContent("开播后 1 小时")
    expect(card).toHaveTextContent("区间 4 分钟")
    expect(card).toHaveTextContent("翻唱")
    expect(within(card).getByText("待确认", { selector: "span" })).toBeInTheDocument()
    expect(card).toHaveTextContent("晴天 · 周杰伦")

    const candidates = within(card).getByRole("list", { name: "候选歌曲" })
    expect(within(candidates).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("晴天 · 周杰伦61%"),
      expect.stringContaining("夜曲 · 周杰伦42%"),
    ])

    // 字幕默认收起
    expect(within(card).queryByText("故事的小黄花 从出生那年就飘着")).not.toBeInTheDocument()
    await user.click(within(card).getByRole("button", { name: "查看区间内字幕（14 字）" }))
    expect(within(card).getByText("故事的小黄花 从出生那年就飘着")).toBeInTheDocument()

    expect(screen.getByRole("combobox", { name: "识别状态" })).toHaveTextContent("待确认")
  })

  it("确认、选这个、都不是、重置：各自 PUT 到 matches/{song_id}，body 不同，之后刷新列表与统计", async () => {
    const user = userEvent.setup()
    const matches = recorder(API_PATH.adminSongbookMatch, MATCH_OK)
    await renderAdmin({ handlers: [matches.handler] })
    await openReviews(user)
    const card = await screen.findByRole("article")
    await waitFor(() => expect(statRequests().length).toBeGreaterThan(0))
    const reviewsBefore = reviewRequests().length
    const statsBefore = statRequests().length

    await user.click(within(card).getByRole("button", { name: "就是这首" }))
    await waitFor(() => expect(matches.calls).toHaveLength(1))
    await user.click(within(card).getAllByRole("button", { name: "选这个" })[1])
    await waitFor(() => expect(matches.calls).toHaveLength(2))
    await user.click(within(card).getByRole("button", { name: "都不是" }))
    await waitFor(() => expect(matches.calls).toHaveLength(3))
    await user.click(within(card).getByRole("button", { name: "重置" }))
    await waitFor(() => expect(matches.calls).toHaveLength(4))

    expect(matches.calls.map((call) => call.method)).toEqual(["PUT", "PUT", "PUT", "PUT"])
    expect(matches.calls.map((call) => call.path)).toEqual(Array(4).fill(`/api/v1/admin/songbook/matches/${songId(1)}`))
    expect(matches.calls.map((call) => call.body)).toEqual([
      { action: "confirm" },
      { action: "correct", library_song_id: librarySongId(1) },
      { action: "reject" },
      { action: "reset" },
    ])
    await waitFor(() => expect(reviewRequests().length).toBeGreaterThan(reviewsBefore))
    await waitFor(() => expect(statRequests().length).toBeGreaterThan(statsBefore))
  })

  it("没有候选时「就是这首」禁用；没有字幕时说明", async () => {
    await renderAdmin({ handlers: [
      http.get(API_PATH.adminSongbookReviews, () => responses.ok({
        items: [{ ...reviewItemsFixture()[0], candidates: [], identification: REVIEW_WITHOUT_CANDIDATE, asr_text: "", asr_chars: 0 }],
        next_cursor: null,
      })),
    ] })
    const user = userEvent.setup()
    await openReviews(user)

    const card = await screen.findByRole("article")
    expect(within(card).getByRole("button", { name: "就是这首" })).toBeDisabled()
    expect(within(card).getByText("没有候选。可以在曲库里搜索后纠正，或者判定「都不是」。")).toBeInTheDocument()
    expect(within(card).getByText("这一段没有字幕。")).toBeInTheDocument()
    expect(within(card).getByRole("button", { name: "都不是" })).toBeEnabled()
  })

  it("搜索曲库纠正为…：按关键词搜曲库，点一首就提交 correct", async () => {
    const user = userEvent.setup()
    const matches = recorder(API_PATH.adminSongbookMatch, MATCH_OK)
    await renderAdmin({ handlers: [matches.handler] })
    await openReviews(user)
    const card = await screen.findByRole("article")

    await user.click(within(card).getByRole("button", { name: "搜索曲库纠正为…" }))
    await user.type(within(card).getByRole("textbox", { name: "曲库关键词" }), "夜曲")

    const results = await within(card).findByRole("list", { name: "曲库搜索结果" })
    await waitFor(() => expect(songListRequests().at(-1)?.searchParams.get("q")).toBe("夜曲"))
    await user.click(within(results).getByRole("button", { name: "夜曲 · 周杰伦" }))

    await waitFor(() => expect(matches.calls).toHaveLength(1))
    expect(matches.calls[0].body).toEqual({ action: "correct", library_song_id: librarySongId(1) })
    await waitFor(() => expect(within(card).queryByRole("group", { name: "搜索曲库纠正" })).not.toBeInTheDocument())
  })

  it("筛选：状态下拉、关键词与锁定的主播 UID 写进请求", async () => {
    const user = userEvent.setup()
    await renderAdmin()
    await openReviews(user)
    await screen.findByRole("article")

    await user.click(screen.getByRole("combobox", { name: "识别状态" }))
    await user.click(await screen.findByRole("option", { name: "未识别" }))
    await user.type(screen.getByRole("textbox", { name: "关键词" }), "晴天")

    await waitFor(() => {
      const url = reviewRequests().at(-1)
      expect(url?.searchParams.get("status")).toBe("none")
      expect(url?.searchParams.get("streamer_uid")).toBe("433351")
      expect(url?.searchParams.get("q")).toBe("晴天")
    })
  })

  it("复核操作失败时说明原因（409 没有可确认的候选）", async () => {
    const user = userEvent.setup()
    await renderAdmin({ handlers: [
      http.put(API_PATH.adminSongbookMatch, () => HttpResponse.json({ error: "no candidate to confirm" }, { status: 409 })),
    ] })
    await openReviews(user)
    const card = await screen.findByRole("article")

    await user.click(within(card).getByRole("button", { name: "就是这首" }))

    expect(await within(card).findByRole("alert")).toHaveTextContent("这段演唱没有可确认的候选")
  })

  it("重新识别：选范围、填目标、提交，结果用提示条展示", async () => {
    const user = userEvent.setup()
    const rescans = recorder(API_PATH.adminSongbookRescan, rescanFixture())
    await renderAdmin({ handlers: [rescans.handler] })
    await openReviews(user)
    await user.click(screen.getByRole("button", { name: "重新识别" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("重新识别")

    // 目标不合法时不提交
    await user.type(within(dialog).getByRole("textbox", { name: "主播 UID" }), "abc")
    await user.click(within(dialog).getByRole("button", { name: "开始重扫" }))
    expect(await within(dialog).findByText("主播 UID 应该是纯数字。")).toBeInTheDocument()
    expect(rescans.calls).toHaveLength(0)

    await user.clear(within(dialog).getByRole("textbox", { name: "主播 UID" }))
    await user.type(within(dialog).getByRole("textbox", { name: "主播 UID" }), "433351")
    await user.click(within(dialog).getByRole("button", { name: "开始重扫" }))
    await waitFor(() => expect(rescans.calls).toHaveLength(1))
    expect(rescans.calls[0]).toMatchObject({ method: "POST", path: "/api/v1/admin/songbook/rescan" })
    expect(rescans.calls[0].body).toEqual({ scope: "streamer", streamer_uid: "433351" })
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(await screen.findByText(/已加入队列 120 段，已处理 120 段，全部处理完毕/)).toBeInTheDocument()

    // 换成某一场
    await user.click(screen.getByRole("button", { name: "重新识别" }))
    const again = await screen.findByRole("dialog")
    await user.click(within(again).getByRole("combobox", { name: "重扫范围" }))
    await user.click(await screen.findByRole("option", { name: "某一场" }))
    await user.type(within(again).getByRole("textbox", { name: "场次 ID" }), sessions[0].session_id.toUpperCase())
    await user.click(within(again).getByRole("button", { name: "开始重扫" }))
    await waitFor(() => expect(rescans.calls).toHaveLength(2))
    expect(rescans.calls[1].body).toEqual({ scope: "session", session_id: sessions[0].session_id })
  })

  it("全部重扫只带 scope=all", async () => {
    const user = userEvent.setup()
    const rescans = recorder(API_PATH.adminSongbookRescan, rescanFixture())
    await renderAdmin({ handlers: [rescans.handler] })
    await openReviews(user)
    await user.click(screen.getByRole("button", { name: "重新识别" }))
    const dialog = await screen.findByRole("dialog")

    await user.click(within(dialog).getByRole("combobox", { name: "重扫范围" }))
    await user.click(await screen.findByRole("option", { name: "全部" }))
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole("button", { name: "开始重扫" }))

    await waitFor(() => expect(rescans.calls).toHaveLength(1))
    expect(rescans.calls[0].body).toEqual({ scope: "all" })
  })

  it("复核列表取不到时说明并可重试", async () => {
    let failing = true
    await renderAdmin({ handlers: [
      http.get(API_PATH.adminSongbookReviews, () => (failing ? responses.unavailable() : responses.ok({ items: reviewItemsFixture(), next_cursor: null }))),
    ] })
    const user = userEvent.setup()
    await openReviews(user)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("复核列表没能取回来")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }))
    expect(await screen.findByRole("article")).toBeInTheDocument()
  })
})
