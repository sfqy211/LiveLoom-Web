import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, type RequestHandler } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture } from "@/test/fixtures/api-overview"
import { calendarFixture, sessionSongsFixture } from "@/test/fixtures/api-songbook"
import { sessionId, sessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"
import { beijingMonth, loadedAtMs } from "./songbook-copy"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

const UID = STREAMERS[0].streamer_uid
const PATH = `/streamers/${UID}/schedule`

const profileHandler = () =>
  http.get(API_PATH.streamerProfile, ({ request }) => {
    const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
    return responses.ok(streamerProfileFixture(STREAMERS[0], days))
  })

/** 回请求里的那个月；只有 2026-12 有数据，别的月份是空的。 */
function calendarHandler(): RequestHandler {
  return http.get(API_PATH.songbookCalendar, ({ request }) => {
    const month = new URL(request.url).searchParams.get("month") ?? ""
    return responses.ok(month === "2026-12" ? calendarFixture(month) : { month, days: [], truncated: false })
  })
}

const songsHandler = () =>
  http.get(API_PATH.songbookSessionSongs, () => responses.ok(sessionSongsFixture()))

async function renderSchedule(entry = `${PATH}?month=2026-12`, handlers: RequestHandler[] = [profileHandler(), calendarHandler(), songsHandler()]) {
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

const calendarRequests = () => requestsTo(mock.requests, "/api/v1/songbook/calendar")
const songListRequests = () => requestsTo(mock.requests, "/songs").filter((url) => url.pathname.includes("/songbook/sessions/"))

describe("StreamerSchedulePage · 月份", () => {
  it("没写月份时看页面加载那一刻的「本月」，并按它请求日历", async () => {
    await renderSchedule(PATH)

    expect(await screen.findByRole("heading", { level: 1, name: "夜航星" })).toBeInTheDocument()
    await waitFor(() => expect(calendarRequests()).toHaveLength(1))
    expect(calendarRequests()[0].searchParams.get("month")).toBe(beijingMonth(loadedAtMs))
    expect(calendarRequests()[0].searchParams.get("streamer_uid")).toBe(UID)
    const tabs = screen.getByRole("tablist", { name: "主播页面" })
    expect(within(tabs).getByRole("tab", { name: "日程" })).toHaveAttribute("aria-selected", "true")
  })

  it("上个月 / 下个月写进 URL 并体现在请求上", async () => {
    const user = userEvent.setup()
    const { router } = await renderSchedule()
    await screen.findByRole("group", { name: /的日程，每天一格/ })

    await user.click(screen.getByRole("button", { name: "下个月" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ month: "2027-01" }))
    await waitFor(() => expect(calendarRequests().at(-1)?.searchParams.get("month")).toBe("2027-01"))
    await waitFor(() => expect(screen.getByRole("heading", { level: 2, name: "2027年1月" })).toBeInTheDocument())
    expect(await screen.findByText("这个月没有直播记录")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "回到本月" })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "上个月" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ month: "2026-12" }))
    await waitFor(() => expect(calendarRequests().at(-1)?.searchParams.get("month")).toBe("2026-12"))
    expect(await screen.findByRole("button", { name: /2026-12-13/ })).toBeInTheDocument()
  })

  it("链接里只写了 day 时，月份跟着那一天走", async () => {
    await renderSchedule(`${PATH}?day=2026-12-13`)

    expect(await screen.findByRole("heading", { level: 2, name: "2026年12月" })).toBeInTheDocument()
    expect(calendarRequests()[0].searchParams.get("month")).toBe("2026-12")
  })

  it("非法的月份与日期在发请求前被丢弃，地址栏也被整理干净", async () => {
    const { router } = await renderSchedule(`${PATH}?month=2026-13&day=2026-02-30`)

    await screen.findByRole("heading", { level: 1, name: "夜航星" })
    await waitFor(() => expect(calendarRequests()).toHaveLength(1))
    expect(calendarRequests()[0].searchParams.get("month")).toBe(beijingMonth(loadedAtMs))
    expect(router.state.location.search).toEqual({})
  })
})

describe("StreamerSchedulePage · 日历", () => {
  it("有场次的日期是可点选的按钮，写明几场、有没有演唱；没场次的日子只是数字", async () => {
    await renderSchedule()

    const grid = await screen.findByRole("group", { name: /2026年12月.*的日程，每天一格/ })
    const day13 = within(grid).getByRole("button", { name: "2026-12-13 周日 · 1 场，有演唱" })
    const day6 = within(grid).getByRole("button", { name: "2026-12-06 周日 · 1 场" })
    expect(within(grid).getAllByRole("button")).toHaveLength(2)
    expect(day13).toHaveTextContent("13")
    expect(day13).toHaveTextContent("1 场")
    expect(day13).toHaveTextContent("有演唱")
    expect(day6).toHaveTextContent("6")
    expect(day6).not.toHaveTextContent("有演唱")
    // 没选日期时默认看这个月最近一个有场次的日期
    expect(day13).toHaveAttribute("aria-pressed", "true")
    expect(day6).toHaveAttribute("aria-pressed", "false")
    // 只有一个日期格在 Tab 顺序里，方向键在它们之间移动
    expect(day13).toHaveAttribute("tabindex", "0")
    expect(day6).toHaveAttribute("tabindex", "-1")
    expect(within(grid).queryByRole("button", { name: /2026-12-01/ })).not.toBeInTheDocument()
  })

  it("点选日期写进 URL；方向键把焦点移到另一个有场次的日期，回车选中它", async () => {
    const user = userEvent.setup()
    const { router } = await renderSchedule()
    const grid = await screen.findByRole("group", { name: /的日程，每天一格/ })

    await user.click(within(grid).getByRole("button", { name: "2026-12-06 周日 · 1 场" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ month: "2026-12", day: "2026-12-06" }))
    expect(await screen.findByRole("heading", { name: "周三杂谈" })).toBeInTheDocument()

    await user.keyboard("{End}")
    expect(within(grid).getByRole("button", { name: /2026-12-13/ })).toHaveFocus()
    await user.keyboard("{ArrowLeft}")
    expect(within(grid).getByRole("button", { name: /2026-12-06/ })).toHaveFocus()
    await user.keyboard("{ArrowRight}")
    await user.keyboard("{Enter}")
    await waitFor(() => expect(router.state.location.search).toEqual({ month: "2026-12", day: "2026-12-13" }))
  })

  it("选中的日期没有直播时说明，并给回最近一天的出口", async () => {
    const user = userEvent.setup()
    const { router } = await renderSchedule(`${PATH}?month=2026-12&day=2026-12-01`)

    expect(await screen.findByText("这一天没有直播记录")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "看最近有直播的一天" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ month: "2026-12" }))
    expect(await screen.findByRole("heading", { name: /12月13日 周日/ })).toBeInTheDocument()
  })

  it("truncated 时提示这个月没有列全", async () => {
    await renderSchedule(`${PATH}?month=2026-12`, [
      profileHandler(),
      http.get(API_PATH.songbookCalendar, () => responses.ok(calendarFixture("2026-12", true))),
      songsHandler(),
    ])

    expect(await screen.findByText(/这个月的场次没有列全/)).toBeInTheDocument()
  })

  it("日历取不到时说明原因并可重试", async () => {
    let failing = true
    await renderSchedule(`${PATH}?month=2026-12`, [
      profileHandler(),
      http.get(API_PATH.songbookCalendar, ({ request }) =>
        failing ? responses.invalid("invalid month") : responses.ok(calendarFixture(new URL(request.url).searchParams.get("month") ?? ""))),
    ])

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("这个请求无法完成")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }))
    expect(await screen.findByRole("group", { name: /的日程，每天一格/ })).toBeInTheDocument()
  })
})

describe("StreamerSchedulePage · 当天清单", () => {
  const START = sessions[0].live_start_ms

  it("每场显示时间、标题、演唱与已识别计数；清单按开唱时刻排序，整行是到场次对应时刻的链接", async () => {
    await renderSchedule()

    const card = await screen.findByRole("article", { name: sessions[0].title })
    expect(within(card).getByText("演唱 3 首 · 已识别 2 首")).toBeInTheDocument()
    expect(within(card).getByText(/12月13日 周日 18:47 – 20:38/)).toBeInTheDocument()
    // 封面是外链：不带 referrer
    expect(card.querySelector("img")).toHaveAttribute("referrerPolicy", "no-referrer")

    const list = await within(card).findByRole("list", { name: "本场演唱清单" })
    const rows = within(list).getAllByRole("listitem")
    expect(rows.map((row) => row.querySelector("a")?.getAttribute("href"))).toEqual([
      `/sessions/${sessionId(1)}?at=${START + 42 * 60_000 + 17_000}`,
      `/sessions/${sessionId(1)}?at=${START + 60 * 60_000}`,
      `/sessions/${sessionId(1)}?at=${START + 70 * 60_000}`,
    ])
    // 直播内时间点 + 北京时间 + 歌名 · 歌手 + 状态
    expect(rows[0]).toHaveTextContent("开播后 0:42:17")
    expect(rows[0]).toHaveTextContent("19:29:23")
    expect(rows[0]).toHaveTextContent("夜曲 · 周杰伦")
    expect(rows[0]).toHaveTextContent("翻唱")
    expect(within(rows[0]).getByText("自动识别")).toBeInTheDocument()
    expect(rows[1]).toHaveTextContent("开播后 1:00:00")
    expect(rows[1]).toHaveTextContent("晴天 · 周杰伦")
    expect(within(rows[1]).getByText("待确认")).toBeInTheDocument()
    // 没有歌名但有报幕：写「报幕：《…》」
    expect(rows[2]).toHaveTextContent("报幕：《一首新歌》")
    expect(rows[2]).toHaveTextContent("主播原创")
    expect(within(rows[2]).getByText("未识别")).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    await waitFor(() => expect(document.title).toBe("夜航星的日程 · 万象台"))
  })

  it("清单可以收起再展开", async () => {
    const user = userEvent.setup()
    await renderSchedule()
    const card = await screen.findByRole("article", { name: sessions[0].title })
    const toggle = within(card).getByRole("button", { name: "收起" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")

    await user.click(toggle)

    expect(within(card).getByRole("button", { name: "展开" })).toHaveAttribute("aria-expanded", "false")
    expect(within(card).queryByRole("list", { name: "本场演唱清单" })).not.toBeInTheDocument()
    await user.click(within(card).getByRole("button", { name: "展开" }))
    expect(within(card).getByRole("list", { name: "本场演唱清单" })).toBeInTheDocument()
  })

  it("song_count 为 0 的场次显示「本场没有演唱记录」，不去请求清单", async () => {
    await renderSchedule(`${PATH}?month=2026-12&day=2026-12-06`)

    const card = await screen.findByRole("article", { name: "周三杂谈" })
    expect(within(card).getByText("本场没有演唱记录")).toBeInTheDocument()
    expect(within(card).queryByRole("button", { name: /收起|展开/ })).not.toBeInTheDocument()
    expect(songListRequests()).toHaveLength(0)
  })

  it("清单取不到时在卡片里说明并可重试", async () => {
    let failing = true
    await renderSchedule(`${PATH}?month=2026-12`, [
      profileHandler(), calendarHandler(),
      http.get(API_PATH.songbookSessionSongs, () => (failing ? responses.unavailable() : responses.ok(sessionSongsFixture()))),
    ])
    const card = await screen.findByRole("article", { name: sessions[0].title })

    const alert = await within(card).findByRole("alert")
    expect(alert).toHaveTextContent("归档服务暂时不可用")
    failing = false
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }))
    expect(await within(card).findByRole("link", { name: /夜曲/ })).toBeInTheDocument()
  })
})
