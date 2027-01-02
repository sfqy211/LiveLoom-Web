import { QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture } from "@/test/fixtures/api-overview"
import { sessionDetail, sessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import {
  activeDayCount,
  buildHeatmap,
  buildMonthGrid,
  clampMonth,
  dayFromIndex,
  dayIndex,
  describeActivity,
  describeDay,
  describeMonthActivity,
  formatMonthTitle,
  isFullMonthRange,
  monthRange,
  shiftMonth,
  weekdayIndex,
} from "./heatmap"
import { formatDateFilterLabel, rangeFrom } from "./range-values"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

function profileHandler(streamerIndex = 0) {
  return http.get(API_PATH.streamerProfile, ({ request }) => {
    const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
    return responses.ok(streamerProfileFixture(STREAMERS[streamerIndex], days))
  })
}

/** 按 from/to/date 筛场次，并分页。和真实后端的口径一致，断言才有意义。 */
function sessionHandler(list = sessions) {
  return http.get(API_PATH.list, ({ request }) => {
    const params = new URL(request.url).searchParams
    const uid = params.get("uid")
    const offset = Number(params.get("offset") ?? 0)
    const limit = Number(params.get("limit") ?? 30)
    const matched = list.filter((item) => !uid || item.streamer_uid === uid)
    return responses.ok({
      sessions: matched.slice(offset, offset + limit),
      total: matched.length,
    })
  })
}

async function renderDetail(
  entry = `/streamers/${STREAMERS[0].streamer_uid}`,
  handlers?: Parameters<typeof mock.reset>,
) {
  mock.reset(
    ...(handlers ?? [profileHandler(), sessionHandler()]),
    http.get(API_PATH.detail, ({ params }) => {
      const item = sessions.find((session) => session.session_id === params.id)
      return item ? responses.ok(sessionDetail(item)) : responses.notFound()
    }),
    http.get(API_PATH.events, () => responses.ok({ events: [], next: null, total: 0 })),
    http.get(API_PATH.roomChanges, ({ params }) => responses.ok({ session_id: params.id, changes: [] })),
    http.get(API_PATH.online, ({ params }) => responses.ok({ session_id: params.id, samples: [] })),
  )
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

const listRequests = () => requestsTo(mock.requests, "/api/v1/sessions")

describe("heatmap · grid", () => {
  it("一列一周，行是周一…周日；起止日的补白不画格子", () => {
    // 2026-12-01 是周二，2026-12-13 是周日
    const { weeks } = buildHeatmap("2026-12-01", "2026-12-13", [])
    expect(weeks).toHaveLength(2)
    // 第一列：周一补白 + 周二…周日 = 1 个空 + 6 个格子
    expect(weeks[0].filter((cell) => cell.day !== null)).toHaveLength(6)
    expect(weeks[1].filter((cell) => cell.day !== null)).toHaveLength(7)
    expect(weeks[0][1].day).toBe("2026-12-01")
    expect(weeks[1][6].day).toBe("2026-12-13")
  })

  it("亮度按当天场次分档：0 不点亮，1 场最低，4 场封顶", () => {
    const activity = [
      { day: "2026-12-02", sessions: 1, events: 10, watched: 0 },
      { day: "2026-12-03", sessions: 2, events: 10, watched: 0 },
      { day: "2026-12-04", sessions: 3, events: 10, watched: 0 },
      { day: "2026-12-05", sessions: 4, events: 10, watched: 0 },
      { day: "2026-12-06", sessions: 9, events: 10, watched: 0 },
    ]
    const { weeks } = buildHeatmap("2026-12-01", "2026-12-06", activity)
    const byDay = new Map(weeks.flat().map((cell) => [cell.day, cell]))
    expect(byDay.get("2026-12-02")?.level).toBe(1)
    expect(byDay.get("2026-12-03")?.level).toBe(2)
    expect(byDay.get("2026-12-04")?.level).toBe(3)
    expect(byDay.get("2026-12-05")?.level).toBe(4)
    // 5 场以上不会超过最高档
    expect(byDay.get("2026-12-06")?.level).toBe(4)
    // 没有直播的日子是 0 档
    expect(byDay.get("2026-12-01")?.level).toBe(0)
  })

  it("区间非法时返回空点阵，不抛错", () => {
    expect(buildHeatmap("2026-12-13", "2026-12-01", []).weeks).toEqual([])
  })
})

describe("heatmap · helpers", () => {
  it("日期与天序号互逆", () => {
    expect(dayIndex("1970-01-01")).toBe(0)
    expect(dayFromIndex(dayIndex("2026-12-13"))).toBe("2026-12-13")
  })

  it("星期序号是 0 = 周一 … 6 = 周日", () => {
    // 2026-12-14 是周一
    expect(weekdayIndex("2026-12-14")).toBe(0)
    expect(weekdayIndex("2026-12-13")).toBe(6)
  })

  it("说明文字里有天数与场次", () => {
    const activity = [{ day: "2026-12-13", sessions: 2, events: 10, watched: 0 }]
    expect(activeDayCount(activity)).toBe(1)
    expect(describeActivity(activity, 30)).toBe("最近 30 天里，有 1 天在直播，共 2 场。")
    expect(describeActivity([], 30)).toBe("最近 30 天没有直播记录。")
  })

  it("单格文案区分「没直播」和「几场」", () => {
    expect(describeDay({ day: "2026-12-13", sessions: 0, events: 0 })).toContain(
      "没有直播",
    )
    expect(describeDay({ day: "2026-12-13", sessions: 2, events: 10 })).toContain(
      "2 场",
    )
  })

  it("月历网格按周一至周日补齐首尾，范围外标记不可选", () => {
    expect(formatMonthTitle("2026-12")).toBe("2026年12月")
    expect(monthRange("2026-02")).toEqual({ from: "2026-02-01", to: "2026-02-28" })
    expect(monthRange("2024-02")).toEqual({ from: "2024-02-01", to: "2024-02-29" })
    expect(isFullMonthRange({ from: "2026-12-01", to: "2026-12-31" })).toBe("2026-12")
    expect(isFullMonthRange({ from: "2026-12-01", to: "2026-12-13" })).toBeUndefined()
    expect(shiftMonth("2026-01", -1)).toBe("2025-12")
    expect(shiftMonth("2026-12", 1)).toBe("2027-01")
    expect(clampMonth("2025-10", "2025-12", "2026-12")).toBe("2025-12")
    expect(clampMonth("2027-01", "2025-12", "2026-12")).toBe("2026-12")

    // 2026-12-01 是周二，首格周一补白；共 31 天，末尾补白到 35 格
    const cells = buildMonthGrid(
      "2026-12",
      "2026-12-01",
      "2026-12-13",
      [{ day: "2026-12-13", sessions: 2, events: 10, watched: 0 }],
    )
    expect(cells).toHaveLength(35)
    expect(cells[0].day).toBeNull()
    expect(cells[1]).toMatchObject({ day: "2026-12-01", dayNumber: 1, inRange: true, level: 0 })
    expect(cells[13]).toMatchObject({ day: "2026-12-13", dayNumber: 13, inRange: true, level: 2 })
    expect(cells[14]).toMatchObject({ day: "2026-12-14", dayNumber: 14, inRange: false, level: 0 })
    expect(cells[34].day).toBeNull()

    expect(describeMonthActivity("2026-12", [{ day: "2026-12-13", sessions: 2, events: 10, watched: 0 }]))
      .toBe("2026年12月有 1 天在直播，共 2 场。")
    expect(describeMonthActivity("2026-11", [{ day: "2026-12-13", sessions: 2, events: 10, watched: 0 }]))
      .toBe("2026年11月没有直播记录。")
  })
})

describe("rangeFrom", () => {
  it("按最后一场开播日往回数 N 天，含最后一天", () => {
    expect(rangeFrom("2026-12-13", "7")).toBe("2026-12-07")
    expect(rangeFrom("2026-12-13", "30")).toBe("2026-11-14")
  })

  it("筛选栏文案区分单日、整月与任意区间", () => {
    expect(formatDateFilterLabel({ from: "2026-12-13", to: "2026-12-13" })).toBe("2026-12-13")
    expect(formatDateFilterLabel({ from: "2026-12-01", to: "2026-12-31" })).toBe("2026年12月")
    expect(formatDateFilterLabel({ from: "2026-11-10", to: "2026-11-18" })).toBe("2026-11-10 至 2026-11-18")
  })
})

describe("StreamerDetailPage · normal", () => {
  it("一页只有一个 h1，是主播名；累计数字在下方", async () => {
    await renderDetail()

    expect(await screen.findByRole("heading", { level: 1, name: "夜航星" })).toBeInTheDocument()
    expect(screen.getByRole("navigation", { name: "主导航" })).toBeVisible()
    expect(screen.getByRole("combobox", { name: "搜索主播" })).toBeVisible()
    expect(screen.getByRole("link", { name: "主播名录" })).toHaveAttribute("href", "/streamers")
    expect(screen.getByText("UID 433351")).toBeInTheDocument()
    expect(screen.getByText("房间 5050")).toBeInTheDocument()
    // 42 场、5.1 万条事件（formatCount 压缩过万）
    expect(screen.getByText("42")).toBeInTheDocument()
    expect(screen.getByText("场直播")).toBeInTheDocument()
  })

  it("直播活跃度默认收起且默认月历，展开后可悬停预览并切换到年历", async () => {
    const user = userEvent.setup()
    await renderDetail()
    const toggle = await screen.findByRole("button", { name: "直播活跃度" })
    const viewGroup = screen.getByRole("group", { name: "活跃度视图" })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(within(viewGroup).getByRole("button", { name: "月历" })).toHaveAttribute("aria-pressed", "true")
    expect(within(viewGroup).getByRole("button", { name: "年历" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.queryByRole("group", { name: /直播活跃度，每天一格/ })).not.toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")

    const monthGrid = screen.getByRole("group", { name: "2026年12月直播活跃度，每天一格" })
    const monthCells = within(monthGrid).getAllByRole("button")
    expect(monthCells.length).toBe(13)
    expect(screen.getByText("每日开播场次")).toHaveTextContent("每日开播场次01234+")

    const activeMonthCell = monthCells.find((cell) => cell.getAttribute("aria-label")?.includes("场，"))
    expect(activeMonthCell).toBeTruthy()
    await user.hover(activeMonthCell as HTMLElement)
    expect(
      screen.getByText(activeMonthCell?.getAttribute("aria-label") ?? "", { selector: "p" }),
    ).toBeInTheDocument()

    await user.click(within(viewGroup).getByRole("button", { name: "年历" }))
    const heatmap = screen.getByRole("group", { name: /最近 365 天的直播活跃度，每天一格/ })
    const cells = within(heatmap).getAllByRole("button")
    expect(cells.length).toBeGreaterThan(300)
    expect(heatmap.querySelector("[title]")).toBeNull()

    // 没有直播的日子：名称里写「没有直播」
    const empty = cells.find((cell) => cell.getAttribute("aria-label")?.includes("没有直播"))
    expect(empty).toBeTruthy()

    // 有直播的日子：名称里有场次；悬停之后提示区换成这一天
    const active = cells.find((cell) => cell.getAttribute("aria-label")?.includes("场，"))
    expect(active).toBeTruthy()
    await user.hover(active as HTMLElement)
    expect(
      screen.getByText(active?.getAttribute("aria-label") ?? "", { selector: "p" }),
    ).toBeInTheDocument()
  })

  it("点击月历方格只看当天，方向键预览后可用 Enter 切换，再点选中日恢复时间段", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail(`/streamers/${STREAMERS[0].streamer_uid}?range=7&session=${sessions[0].session_id}`)
    const toggle = await screen.findByRole("button", { name: "直播活跃度" })
    await user.click(toggle)
    const grid = screen.getByRole("group", { name: "2026年12月直播活跃度，每天一格" })
    const last = within(grid).getByRole("button", { name: /2026-12-13 周日/ })
    const previous = within(grid).getByRole("button", { name: /2026-12-12 周六/ })
    await user.click(last)
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("date")).toBe("2026-12-13"))
    expect(last).toHaveAttribute("aria-pressed", "true")
    expect(router.state.location.search.session).toBeUndefined()
    await user.unhover(last)
    expect(screen.getByText("2026-12-13 周日 · 2 场，341 条事件")).toBeInTheDocument()
    await user.keyboard("{ArrowLeft}")
    expect(previous).toHaveFocus()
    expect(screen.getByText("2026-12-12 周六 · 1 场，341 条事件")).toBeInTheDocument()
    await user.keyboard("{Enter}")
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("date")).toBe("2026-12-12"))
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(grid).not.toBeInTheDocument()
    expect(router.state.location.search.day).toBe("2026-12-12")
    await user.keyboard("{Enter}")
    const selected = screen.getByRole("button", { name: /2026-12-12 周六/ })
    expect(selected).toHaveAttribute("aria-pressed", "true")
    await user.click(selected)
    await waitFor(() => expect(router.state.location.search.day).toBeUndefined())
    expect(router.state.location.search.range).toBe("7")
    expect(selected).toHaveAttribute("aria-pressed", "false")
  })

  it("默认近 30 天：列表请求带上「最后一场开播日」往前 30 天的范围", async () => {
    await renderDetail()
    await screen.findByRole("heading", { level: 1, name: "夜航星" })
    await waitFor(() => expect(listRequests().length).toBeGreaterThan(0))

    const url = listRequests()[0]
    expect(url.searchParams.get("uid")).toBe("433351")
    expect(url.searchParams.get("to")).toBe("2026-12-13")
    expect(url.searchParams.get("from")).toBe("2026-11-14")
    expect(url.searchParams.get("limit")).toBe("30")
    // 第一页不带 offset
    expect(url.searchParams.has("offset")).toBe(false)
  })

  it("有识别内容时分类和阅读操作共用一栏，切换分类保留演唱折叠状态", async () => {
    const user = userEvent.setup()
    const first = sessions[0]
    const start = first.live_start_ms
    await renderDetail(`/streamers/${first.streamer_uid}`, [
      profileHandler(),
      sessionHandler([first]),
      http.get(API_PATH.detail, () => responses.ok({
        ...sessionDetail(first), recognition_version: 1, subtitle_batches: 1,
        songs: [{ start_ms: start, end_ms: start + 90000, singing_ms: 80000, needs_review: false }],
      })),
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.detail + "/subtitles", () => responses.ok({
        session_id: first.session_id, batch_count: 1, segments: [],
      })),
    ])
    const toolbarGroup = await screen.findByRole("group", { name: "场次筛选与阅读操作" })
    expect(toolbarGroup.closest(".session-track")).toHaveClass("sticky")
    const toolbar = within(toolbarGroup)
    expect(screen.getByRole("feed")).toHaveClass("overflow-y-auto")
    expect(toolbar.getByRole("searchbox")).toBeVisible()
    expect(toolbar.getByRole("tablist", { name: "事件分类" })).toBeVisible()
    const header = within(screen.getByRole("group", { name: "场次信息与统计" }))
    expect(header.getByRole("heading", { name: first.title })).toBeVisible()
    expect(header.getByRole("region", { name: "总数据" })).toBeVisible()
    expect(header.getByRole("link", { name: "场次详情" })).toBeVisible()
    expect(screen.getAllByRole("tablist", { name: "事件分类" })).toHaveLength(1)
    expect(toolbar.getByRole("button", { name: "字幕" })).toBeInTheDocument()
    expect(toolbar.getByRole("button", { name: "紧凑行距" })).toBeInTheDocument()
    await user.click(toolbar.getByRole("button", { name: "收起演唱" }))
    await user.click(toolbar.getByRole("tab", { name: /弹幕/ }))
    await waitFor(() => expect(toolbar.getByRole("tab", { name: /弹幕/ })).toHaveAttribute("aria-selected", "true"))
    expect(toolbar.getByRole("button", { name: "展开演唱" })).toBeInTheDocument()
  })

  it("热度定位直接请求对应起点，切场次保留分类并清除旧起点", async () => {
    const user = userEvent.setup()
    const first = sessions[0]
    const second = { ...first, title: "上一场歌回", session_id: sessions[1].session_id }
    const target = first.live_start_ms + 3_600_000
    const path = `/streamers/${first.streamer_uid}`
    const { router } = await renderDetail(`${path}?category=chat`, [
      profileHandler(),
      sessionHandler([first, second]),
      http.get(API_PATH.detail, ({ params }) => responses.ok({
        ...sessionDetail(params.id === first.session_id ? first : second),
        watched: params.id === first.session_id ? 233 : 567,
        heat: [
          { category: "chat", first_ms: first.live_start_ms, count: 1 },
          { category: "chat", first_ms: target, count: 153 },
        ],
      })),
    ])
    const track = await screen.findByRole("slider", { name: "按弹幕热度定位记录" })
    expect(screen.getByRole("group", { name: "场次筛选与阅读操作" }).closest(".session-track")).toHaveClass("sticky")
    expect(screen.getByRole("region", { name: "总数据" })).toHaveTextContent("233")
    fireEvent.keyDown(track, { key: "End" })
    await waitFor(() => {
      const params = requestsTo(mock.requests, "/events").at(-1)?.searchParams
      expect(params?.get("at_ms")).toBe(String(target))
      expect(params?.has("from_ms")).toBe(false)
    })
    await user.click(screen.getByRole("button", { name: /上一场歌回/ }))
    await screen.findByRole("heading", { name: second.title })
    expect(screen.getByRole("region", { name: "总数据" })).toHaveTextContent("567")
    expect(router.state.location.pathname).toBe(path)
    expect(router.state.location.search).toMatchObject({ session: second.session_id, category: "chat" })
    await waitFor(() => {
      const requests = requestsTo(mock.requests, `/${second.session_id}/events`)
      expect(requests.at(-1)?.searchParams.get("category")).toBe("chat")
      expect(requests.at(-1)?.searchParams.has("from_ms")).toBe(false)
      expect(requests.at(-1)?.searchParams.has("at_ms")).toBe(false)
    })
  })

  it("左栏场次列表保持精简文字索引，封面只在右侧预览头图显示", async () => {
    const user = userEvent.setup()
    const twoSessions = [
      sessions[0],
      {
        ...sessions[0],
        session_id: "00000000-0000-5000-8000-000000009999",
        title: "没有封面的那场",
        cover_url: null,
        ended: false,
        live_start_ms: sessions[0].live_start_ms - 3_600_000,
      },
    ]
    await renderDetail(`/streamers/${STREAMERS[0].streamer_uid}`, [
      profileHandler(),
      sessionHandler(twoSessions),
      http.get(API_PATH.detail, ({ params }) => {
        const item = twoSessions.find((session) => session.session_id === params.id)
        return item ? responses.ok(sessionDetail(item)) : responses.notFound()
      }),
    ])
    const rows = await screen.findAllByRole("listitem")
    expect(rows).toHaveLength(2)

    for (const row of rows) {
      expect(row.querySelector("img")).toBeNull()
    }
    const endedRow = rows.find((row) => row.textContent?.includes(sessions[0].title))
    const liveRow = rows.find((row) => row.textContent?.includes("没有封面的那场"))
    expect(endedRow?.textContent).not.toContain("已结束")
    expect(liveRow?.textContent).toContain("进行中")

    const header = await screen.findByRole("group", { name: "场次信息与统计" })
    // B 站 CDN 防盗链：封面必须不带 referrer
    expect(header.querySelector("img")).toHaveAttribute("referrerPolicy", "no-referrer")

    await user.click(within(liveRow!).getByRole("button"))
    await waitFor(() => {
      expect(screen.getByRole("group", { name: "场次信息与统计" }).querySelector("img")).toBeNull()
    })
  })
})

describe("StreamerDetailPage · 页签", () => {
  it("头部有「场次 / 歌单」页签，当前页选中，切换后地址跟着变", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail(undefined, [
      profileHandler(),
      sessionHandler(),
      http.get("*/api/v1/songbook/songs", () => responses.ok({ items: [], next_cursor: null, total: 0 })),
    ])

    const tabs = await screen.findByRole("tablist", { name: "主播页面" })
    expect(within(tabs).getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["场次", "歌单"])
    expect(within(tabs).getByRole("tab", { name: "场次" })).toHaveAttribute("aria-selected", "true")
    expect(within(tabs).getByRole("tab", { name: "歌单" })).toHaveAttribute("aria-selected", "false")
    // 只有选中的那格在 Tab 顺序里
    expect(within(tabs).getByRole("tab", { name: "歌单" })).toHaveAttribute("tabindex", "-1")
    expect(within(tabs).getByRole("tab", { name: "场次" })).toHaveAttribute("tabindex", "0")

    await user.click(within(tabs).getByRole("tab", { name: "歌单" }))
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/streamers/${STREAMERS[0].streamer_uid}/songs`))

    const songsTabs = await screen.findByRole("tablist", { name: "主播页面" })
    expect(within(songsTabs).getByRole("tab", { name: "歌单" })).toHaveAttribute("aria-selected", "true")
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })

  it("方向键在页签间切换并跟着移动焦点", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail(undefined, [
      profileHandler(),
      sessionHandler(),
      http.get("*/api/v1/songbook/songs", () => responses.ok({ items: [], next_cursor: null, total: 0 })),
    ])
    const tabs = await screen.findByRole("tablist", { name: "主播页面" })

    within(tabs).getByRole("tab", { name: "场次" }).focus()
    await user.keyboard("{ArrowRight}")
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/streamers/${STREAMERS[0].streamer_uid}/songs`))
    expect(await screen.findByRole("tab", { name: "歌单" })).toHaveFocus()
  })

  it("从歌单页切回场次页，头部是同一位主播、同一个 h1", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail(`/streamers/${STREAMERS[0].streamer_uid}/songs?q=夜曲`, [
      profileHandler(),
      sessionHandler(),
      http.get("*/api/v1/songbook/songs", () => responses.ok({ items: [], next_cursor: null, total: 0 })),
    ])
    const tabs = await screen.findByRole("tablist", { name: "主播页面" })
    await user.click(within(tabs).getByRole("tab", { name: "场次" }))

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/streamers/${STREAMERS[0].streamer_uid}`))
    // 切页签不带过去歌单页的搜索词
    expect(router.state.location.search).toEqual({})
    expect(await screen.findByRole("heading", { level: 1, name: "夜航星" })).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })
})

describe("StreamerDetailPage · 时间段与日期", () => {
  it.each([
    { label: "7 天", range: "7", from: "2026-12-07" },
    { label: "30 天", range: "30", from: "2026-11-14" },
  ])("切到$label时请求对应的区间", async ({ range, from }) => {
    const user = userEvent.setup()
    const { router } = await renderDetail()
    await user.click(await screen.findByRole("button", { name: `${range} 天` }))
    await waitFor(() => expect(router.state.location.search).toMatchObject({ range }))
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("from")).toBe(from))
    expect(listRequests().at(-1)?.searchParams.get("to")).toBe("2026-12-13")
  })

  it.each(["range=all", "range=60", "range=180", "range=365", "from=2025-01-01", "to=2025-02-01"])(
    "旧链接或不完整区间 %s 仍然只请求近 30 天", async query => {
      await renderDetail(`/streamers/433351?${query}`)
      await waitFor(() => expect(listRequests().length).toBeGreaterThan(0))
      expect(listRequests()[0].searchParams.get("from")).toBe("2026-11-14")
      expect(listRequests()[0].searchParams.get("to")).toBe("2026-12-13")
      const presets = screen.getByRole("group", { name: "按时间段筛选场次" })
      expect(within(presets).getAllByRole("button").map(b => b.textContent)).toEqual(["7 天", "30 天"])
    },
  )

  it("点击按日历筛选展开月历，看整月与上个月联动请求，清除后恢复上次快捷范围", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail(`/streamers/433351?range=7&session=${sessions[0].session_id}`)
    const calendarBtn = await screen.findByRole("button", { name: "按日历筛选" })
    expect(calendarBtn).toHaveAttribute("aria-expanded", "false")
    await user.click(calendarBtn)
    expect(calendarBtn).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByRole("group", { name: "2026年12月直播活跃度，每天一格" })).toBeVisible()

    await user.click(screen.getByRole("button", { name: "看整月" }))
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("from")).toBe("2026-12-01"))
    expect(listRequests().at(-1)?.searchParams.get("to")).toBe("2026-12-31")
    expect(router.state.location.search.session).toBeUndefined()
    expect(screen.getByRole("button", { name: "2026年12月" })).toBeVisible()

    await user.click(screen.getByRole("button", { name: "上个月" }))
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("from")).toBe("2026-11-01"))
    expect(listRequests().at(-1)?.searchParams.get("to")).toBe("2026-11-30")
    expect(screen.getByRole("button", { name: "2026年11月" })).toBeVisible()

    await user.click(screen.getByRole("button", { name: "清除日期筛选" }))
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("from")).toBe("2026-12-07"))
    expect(router.state.location.search.to).toBeUndefined()
    expect(screen.getByRole("button", { name: "按日历筛选" })).toBeVisible()
  })

  it("未选整月时切换月份仅浏览不发请求，点击目标月日期按单日筛选", async () => {
    const user = userEvent.setup()
    await renderDetail()
    await user.click(await screen.findByRole("button", { name: "按日历筛选" }))
    await waitFor(() => expect(listRequests().length).toBeGreaterThan(0))
    const calls = listRequests().length

    await user.click(screen.getByRole("button", { name: "上个月" }))
    const novGrid = screen.getByRole("group", { name: "2026年11月直播活跃度，每天一格" })
    expect(novGrid).toBeVisible()
    expect(listRequests()).toHaveLength(calls)

    await user.click(within(novGrid).getByRole("button", { name: /2026-11-20/ }))
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("date")).toBe("2026-11-20"))
    expect(listRequests().at(-1)?.searchParams.has("from")).toBe(false)
    expect(screen.getByRole("button", { name: "2026-11-20" })).toBeVisible()
  })

  it("直接打开区间链接时筛选栏展示区间并支持一键清除", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail("/streamers/433351?from=2026-11-10&to=2026-11-18")
    expect(await screen.findByRole("button", { name: "2026-11-10 至 2026-11-18" })).toBeVisible()
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("from")).toBe("2026-11-10"))
    expect(listRequests().at(-1)?.searchParams.get("to")).toBe("2026-11-18")

    await user.click(screen.getByRole("button", { name: "清除日期筛选" }))
    await waitFor(() => expect(router.state.location.search.from).toBeUndefined())
    expect(router.state.location.search.to).toBeUndefined()
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("from")).toBe("2026-11-14"))
  })

  it("这一天没有直播时说明，并给回时间段的操作", async () => {
    await renderDetail(`/streamers/${STREAMERS[0].streamer_uid}?day=2026-01-01`, [
      profileHandler(),
      http.get(API_PATH.list, () => responses.ok({ sessions: [], total: 0 })),
    ])

    await screen.findByRole("heading", { level: 2, name: "这一天没有直播" })
    expect(screen.getByRole("button", { name: "回到近 30 天" })).toBeInTheDocument()
  })
})

describe("StreamerDetailPage · 分页", () => {
  /** 造 70 场，验证「次数少就全查出来，多了才分页」。 */
  function manySessions() {
    return Array.from({ length: 70 }, (_, index) => ({
      ...sessions[0],
      session_id: `00000000-0000-5000-8000-${String(5000 + index).padStart(12, "0")}`,
      title: `第 ${index + 1} 场`,
      live_start_ms: sessions[0].live_start_ms - index * 3_600_000,
    }))
  }

  it("总数超过一页时出现分页，点下一页带上 offset", async () => {
    const user = userEvent.setup()
    const { router } = await renderDetail(`/streamers/${STREAMERS[0].streamer_uid}`, [
      profileHandler(),
      sessionHandler(manySessions()),
    ])
    await screen.findByRole("heading", { level: 1, name: "夜航星" })

    expect(await screen.findByText("第 1 / 3 页")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "下一页" }))

    await waitFor(() => expect(router.state.location.search).toMatchObject({ page: "2" }))
    await waitFor(() => expect(listRequests().at(-1)?.searchParams.get("offset")).toBe("30"))
    expect(await screen.findByText("第 2 / 3 页")).toBeInTheDocument()
  })

  it("不超过一页时不显示分页", async () => {
    await renderDetail()
    await screen.findByRole("heading", { level: 1, name: "夜航星" })
    await waitFor(() => expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0))
    expect(screen.queryByRole("navigation", { name: "场次分页" })).not.toBeInTheDocument()
  })
})

describe("StreamerDetailPage · errors", () => {
  it("主播不存在时说明找不到，并给回名录的出口", async () => {
    await renderDetail(`/streamers/999999`, [
      http.get(API_PATH.streamerProfile, () => responses.notFound()),
      sessionHandler(),
    ])

    // 404 是「没收录」，不是「服务坏了」：给的是回名录的出口，不是重试
    expect(await screen.findByRole("heading", { level: 1, name: "找不到这位主播" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "回到主播名录" })).toHaveAttribute("href", "/streamers")
    expect(screen.queryByRole("button", { name: "重试" })).not.toBeInTheDocument()
  })

  it("场次取不到时只影响场次区，身份信息仍然显示", async () => {
    await renderDetail(`/streamers/${STREAMERS[0].streamer_uid}`, [
      profileHandler(),
      http.get(API_PATH.list, () => responses.unavailable()),
    ])

    expect(await screen.findByRole("heading", { level: 1, name: "夜航星" })).toBeInTheDocument()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("归档服务暂时不可用")
    expect(within(alert).getByRole("button", { name: "重试" })).toBeInTheDocument()
  })

  it("路径里的 UID 不合法时不去请求接口", async () => {
    await renderDetail(`/streamers/not-a-uid`, [profileHandler(), sessionHandler()])

    expect(await screen.findByRole("heading", { level: 1, name: "找不到这位主播" })).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/api/v1/streamers/not-a-uid")).toHaveLength(0)
  })
})
