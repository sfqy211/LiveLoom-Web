import { SiteNav, TopBar } from "@/components/glass"
import { OverviewPage } from "@/components/overview"
import { StreamerSearch } from "@/components/overview/StreamerSearch"
import { SITE_NAV } from "@/lib/nav"
import { routeTree } from "@/routeTree.gen"
import { QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, HttpResponse } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, overviewFixture } from "@/test/fixtures/api-overview"
import { sessions as fixtureSessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"
import type { SessionSummary, StreamerSummary } from "@/lib/api"

const mock = createApiMock()
const ping = http.get("*/api/v1/ping", () => new HttpResponse(null, { status: 204 }))

beforeAll(() => mock.listen())
afterEach(() => {
  mock.reset()
  localStorage.removeItem("liveloom:read-announcements")
})
afterAll(() => mock.close())

interface RenderOverviewOptions {
  overviewHandler?: ReturnType<typeof http.get>
  noticesHandler?: ReturnType<typeof http.get>
  streamers?: StreamerSummary[]
  sessions?: SessionSummary[]
}

/** 用实际路由验证首页内容和共享顶栏。 */
async function renderOverview({
  overviewHandler = http.get(API_PATH.overview, () => responses.ok(overviewFixture())),
  noticesHandler = http.get("*/api/v1/announcements", () => responses.ok([])),
  streamers = STREAMERS,
  sessions = fixtureSessions,
}: RenderOverviewOptions = {}) {
  mock.reset(
    ping,
    noticesHandler,
    overviewHandler,
    http.get(API_PATH.streamers, () => responses.ok({ streamers })),
    http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })),
  )
  const queryClient = newQueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: ["/"] }),
    context: { queryClient },
    parseSearch,
    stringifySearch,
  })
  await router.load()
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

/** 首页 + 主播与场次替身：边打边搜的测试用这份目录替身。 */
async function renderWithStreamers() {
  mock.reset(
    ping,
    http.get(API_PATH.overview, () => responses.ok(overviewFixture())),
    http.get(API_PATH.list, () =>
      responses.ok({ sessions: fixtureSessions, total: fixtureSessions.length }),
    ),
    http.get(API_PATH.streamers, ({ request }) => {
      const q = new URL(request.url).searchParams.get("q")?.toLowerCase()
      const matched = STREAMERS.filter(
        (item) =>
          !q ||
          item.streamer_name.toLowerCase().includes(q) ||
          item.streamer_uid === q ||
          item.room_id === q,
      )
      return responses.ok({ streamers: matched })
    }),
  )
  const queryClient = newQueryClient()
  const opened: string[] = []
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <>
          <TopBar
            nav={<SiteNav items={SITE_NAV} />}
            controls={<StreamerSearch size="sm" onOpenStreamer={(uid) => opened.push(uid)} />}
          />
          <OverviewPage
            range="24h"
            onRangeChange={() => undefined}
          />
        </>
      ),
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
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
  return { opened }
}

/** 顶栏常驻的搜索输入框。 */
const searchBox = () => screen.getByRole("combobox", { name: "搜索主播" })

describe("OverviewPage · 方案 B 结构", () => {
  it("呈现沉浸式焦点舞台、单行遥测、此刻正在直播、最新收录场次与今日活跃主播", async () => {
    await renderOverview()

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(screen.getByRole("heading", { level: 1, name: "按主播找回每一场直播" })).toBeInTheDocument()
    const banner = screen.getByRole("banner")
    expect(within(banner).getByRole("combobox", { name: "搜索主播" })).toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(await screen.findByText(/节点在线（\d+ms）/)).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/api/v1/ping")).toHaveLength(1)
    expect(requestsTo(mock.requests, "/api/v1/status")).toHaveLength(0)

    // 单行归档遥测
    expect(await screen.findByText(/6 位主播 · 1,358 条弹幕 · 1 场在播/)).toBeInTheDocument()

    // 三大内容区块标题
    expect(await screen.findByRole("heading", { level: 2, name: "此刻正在直播" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 2, name: "最新收录场次" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 2, name: "今日活跃主播" })).toBeInTheDocument()

    // 焦点舞台默认展示在线峰值最高的在播主播（赛事频道）
    expect(screen.getByText(/此刻最热 · 61\.7 万 在看/)).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/api/v1/sessions")).toHaveLength(1)
    expect(requestsTo(mock.requests, "/api/v1/streamers")).toHaveLength(1)
  })

  it("有最近看过记录时焦点舞台优先展示访问过的主播，清除记录后回到此刻最热", async () => {
    const user = userEvent.setup()
    localStorage.setItem("liveloom:recent-streamers", JSON.stringify([STREAMERS[0].streamer_uid]))
    await renderOverview()

    const hero = await screen.findByRole("region", { name: "焦点直播" })
    expect(await within(hero).findByText("最近看过")).toBeInTheDocument()
    expect(within(hero).getByRole("link", { name: STREAMERS[0].streamer_name })).toBeInTheDocument()

    await user.click(within(hero).getByRole("button", { name: "清除记录" }))
    expect(await within(hero).findByText(/此刻最热 · 61\.7 万 在看/)).toBeInTheDocument()
  })

  it("无人开播时焦点舞台切换为近期热门场次，网格降级为近期精选场次，且支持短线切换", async () => {
    const user = userEvent.setup()
    const offlineStreamers = STREAMERS.map((streamer) => ({ ...streamer, live: false }))
    await renderOverview({ streamers: offlineStreamers })

    expect(await screen.findByText("近期热门场次")).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 2, name: "近期精选场次" })).toBeInTheDocument()

    const switcher = screen.getByRole("group", { name: "切换焦点场次" })
    const buttons = switcher.querySelectorAll("button")
    expect(buttons.length).toBeGreaterThan(1)
    expect(buttons[0]).toHaveAttribute("aria-pressed", "true")

    await user.click(buttons[1])
    expect(buttons[1]).toHaveAttribute("aria-pressed", "true")
    expect(buttons[0]).toHaveAttribute("aria-pressed", "false")
  })

  it("未读公告显示提醒，打开后记住已读，新公告重新提醒", async () => {
    const user = userEvent.setup()
    const old = {
      id: "73ec76bb-87de-4839-9d89-1bcdf0f13b16",
      revision: 1,
      published_at_ms: 1796097600000,
      title: "公告一",
      body: "正文一",
    }
    const next = {
      id: "08cfede7-5012-41ec-ad4c-bf5d57b9fa00",
      revision: 1,
      published_at_ms: 1796184000000,
      title: "公告二",
      body: "正文二",
    }
    const list = [old]
    const renderNotices = () =>
      renderOverview({
        noticesHandler: http.get("*/api/v1/announcements", () => responses.ok(list)),
      })
    const button = () => screen.getByRole("button", { name: "公告" })
    const first = await renderNotices()
    await waitFor(() => expect(button()).toHaveAccessibleDescription("有未读公告"))
    await user.click(button())
    expect(screen.getByRole("dialog", { name: "站点公告" })).toHaveTextContent("正文一")
    expect(button()).not.toHaveAccessibleDescription("有未读公告")
    await user.keyboard("{Escape}")
    expect(button()).toHaveFocus()
    first.unmount()

    const again = await renderNotices()
    await screen.findByText(/节点在线/)
    expect(button()).not.toHaveAccessibleDescription("有未读公告")
    await user.click(button())
    expect(await screen.findByText("正文一")).toBeVisible()
    await user.click(screen.getByRole("button", { name: "关闭公告" }))
    again.unmount()

    list.unshift(next)
    await renderNotices()
    await waitFor(() => expect(button()).toHaveAccessibleDescription("有未读公告"))
    await user.click(button())
    expect(
      screen.getAllByRole("article").map((article) => article.querySelector("h3")?.textContent),
    ).toEqual(["公告二", "公告一"])
  })

  it("公告请求失败可以重试，空列表不显示红点", async () => {
    const user = userEvent.setup()
    let failed = true
    await renderOverview({
      noticesHandler: http.get("*/api/v1/announcements", () =>
        failed ? responses.badGateway() : responses.ok([]),
      ),
    })
    const trigger = screen.getByRole("button", { name: "公告" })
    await user.click(trigger)
    expect(await screen.findByRole("alert")).toHaveTextContent("公告更新失败")
    failed = false
    await user.click(screen.getByRole("button", { name: "重试" }))
    expect(await screen.findByText("暂无公告")).toBeVisible()
    await user.keyboard("{Escape}")
    expect(trigger).not.toHaveAccessibleDescription("有未读公告")
  })

  it("页脚包含品牌和关于入口，关闭后回到原位置", async () => {
    const user = userEvent.setup()
    await renderOverview()
    const about = screen.getByRole("button", { name: "关于" })
    expect(screen.getByRole("contentinfo")).toContainElement(about)
    await user.click(about)
    expect(screen.getByRole("dialog", { name: "关于万象台" })).toHaveTextContent("公开文字归档")
    await user.keyboard("{Escape}")
    expect(about).toHaveFocus()
  })

  it("首页与主播名录双向切换时复用导航滑块", async () => {
    const user = userEvent.setup()
    await renderOverview()
    const nav = screen.getByRole("navigation", { name: "主导航" })
    const thumb = nav.querySelector(".chrome-nav__thumb")
    expect(thumb).toBeInTheDocument()

    await user.click(screen.getByRole("link", { name: "主播" }))
    await screen.findByRole("heading", { name: "主播名录" })
    expect(thumb).toBeInTheDocument()

    await user.click(screen.getByRole("link", { name: "首页" }))
    await screen.findByRole("heading", { level: 2, name: "最新收录场次" })
    expect(thumb).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/api/v1/ping")).toHaveLength(1)
  })
})

describe("OverviewPage · live search", () => {
  it("顶栏搜索框原地输入即搜，不弹出聚焦遮罩，候选直接出现在下面", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    expect(screen.queryByRole("button", { name: "搜索" })).not.toBeInTheDocument()
    await user.type(searchBox(), "夜航")

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(await screen.findByRole("option", { name: /夜航星/ })).toBeInTheDocument()
  })

  it("点候选直接进那位主播的详情页（这里断言回调的 uid）", async () => {
    const user = userEvent.setup()
    const { opened } = await renderWithStreamers()

    await user.type(searchBox(), "433351")
    const option = await screen.findByRole("option", { name: /夜航星/ })
    await user.click(option)

    expect(opened).toEqual(["433351"])
  })

  it("回车进第一位候选", async () => {
    const user = userEvent.setup()
    const { opened } = await renderWithStreamers()

    await user.type(searchBox(), "赛事")
    await screen.findByRole("option", { name: /赛事频道/ })
    await user.keyboard("{Enter}")

    expect(opened).toEqual(["3546687211572101"])
  })

  it("上下键移动高亮，Esc 收起候选", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    await user.type(searchBox(), "事")
    const options = await screen.findAllByRole("option")
    expect(options.length).toBeGreaterThan(0)

    await user.keyboard("{ArrowDown}")
    expect(options[0]).toHaveAttribute("aria-selected", "true")
    await user.keyboard("{ArrowUp}")
    expect(options[0]).toHaveAttribute("aria-selected", "true")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("option")).not.toBeInTheDocument())
  })

  it("搜不到时给一句明确的说明，而不是一个空下拉", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    await user.type(searchBox(), "查无此人")

    expect(await screen.findByText(/没有找到名字、UID 或直播间号匹配/)).toBeInTheDocument()
  })

  it("清空输入后候选收起，也不再发请求", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    await user.type(searchBox(), "夜航")
    await screen.findByRole("option", { name: /夜航星/ })
    const before = requestsTo(mock.requests, "/api/v1/streamers").length

    await user.clear(searchBox())

    await waitFor(() =>
      expect(requestsTo(mock.requests, "/api/v1/streamers")).toHaveLength(before),
    )
    expect(screen.queryByRole("option")).not.toBeInTheDocument()
  })

  it("提示语说明可以输入主播名、UID 与直播间号", async () => {
    await renderWithStreamers()
    expect(searchBox()).toHaveAttribute(
      "placeholder",
      "搜索主播名、UID 或直播间号",
    )
  })
})

describe("OverviewPage · empty", () => {
  it("归档为空时说明还没有场次，不画空图也不编数字", async () => {
    const empty = overviewFixture()
    empty.totals = {
      sessions: 0,
      streamers: 0,
      events: 0,
      chats: 0,
      watched: 0,
      likes: 0,
      live_sessions: 0,
      live_streamers: 0,
      watched_sessions: 0,
      first_live_start_ms: null,
    }
    empty.window = {
      range: "24h",
      bucket_ms: 3_600_000,
      hours: 24,
      start_ms: 0,
      end_ms: 0,
      events: 0,
      previous_events: 0,
      peak: null,
      buckets: [],
    }
    await renderOverview({
      overviewHandler: http.get(API_PATH.overview, () => responses.ok(empty)),
      streamers: [],
      sessions: [],
    })

    expect(await screen.findByText("暂无数据")).toBeInTheDocument()
    expect(screen.queryByRole("heading", { level: 2, name: "此刻正在直播" })).not.toBeInTheDocument()
  })
})

describe("OverviewPage · errors", () => {
  it.each([
    { label: "断网", respond: () => responses.networkFailure(), title: "连不上归档服务" },
    { label: "503", respond: () => responses.unavailable(), title: "归档服务暂时不可用" },
    { label: "数据格式不符", respond: () => responses.ok({ totals: {} }), title: "统计数据读不懂" },
  ])("$label：说明原因，并且有重试", async ({ respond, title }) => {
    await renderOverview({ overviewHandler: http.get(API_PATH.overview, respond) })

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(title)
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })

  it("恢复之后重试就能出内容", async () => {
    const user = userEvent.setup()
    let failing = true
    await renderOverview({
      overviewHandler: http.get(API_PATH.overview, () =>
        failing ? responses.unavailable() : responses.ok(overviewFixture()),
      ),
    })
    await screen.findByRole("alert")

    failing = false
    await user.click(screen.getAllByRole("button", { name: "重试" })[0])

    expect(
      await screen.findByRole("heading", { level: 2, name: "最新收录场次" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})

describe("OverviewPage · 底部", () => {
  it("不再有独立的场次目录入口，也没有窗口终点这类说明", async () => {
    await renderOverview()
    await screen.findByRole("heading", { level: 2, name: "最新收录场次" })

    expect(screen.queryByRole("link", { name: /场次目录/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/截至/)).not.toBeInTheDocument()
  })
})
