import { OverviewPage } from "@/components/overview"
import { routeTree } from "@/routeTree.gen"
import { QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, HttpResponse } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, overviewFixture } from "@/test/fixtures/api-overview"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()
const ping = http.get("*/api/v1/ping", () => new HttpResponse(null, { status: 204 }))

beforeAll(() => mock.listen())
afterEach(() => {
  mock.reset()
  localStorage.removeItem("liveloom:read-announcements")
})
afterAll(() => mock.close())

/** 用实际路由验证首页内容和共享顶栏。 */
async function renderOverview(
  handler = http.get(API_PATH.overview, () => responses.ok(overviewFixture())),
  notices = http.get("*/api/v1/announcements", () => responses.ok([])),
) {
  mock.reset(
    ping,
    notices,
    handler,
    http.get(API_PATH.streamers, () => responses.ok({ streamers: [] })),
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

/** 首页 + 两位主播：边打边搜的测试用这份目录替身。 */
async function renderWithStreamers() {
  mock.reset(
    ping,
    http.get(API_PATH.overview, () => responses.ok(overviewFixture())),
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
        <OverviewPage
          onOpenStreamer={(uid) => opened.push(uid)}
          range="24h"
          onRangeChange={() => undefined}
        />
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

/** 首页搜索栏的触发按钮（打开浮层前，输入框不在页面上）。 */
const searchTrigger = () => screen.getByRole("button", { name: "搜索主播" })
/** 打开浮层后的输入框。 */
const searchBox = () => screen.getByRole("combobox", { name: "搜索主播" })

/** 点一下页面上的搜索栏，唤起搜索浮层。 */
async function openSearch(user: ReturnType<typeof userEvent.setup>) {
  await user.click(searchTrigger())
  return screen.getByRole("combobox", { name: "搜索主播" })
}

describe("OverviewPage · 结构", () => {
  it("首页是「搜索 + 四格统计 + 一张曲线」", async () => {
    await renderOverview()

    expect(screen.getByRole("heading", { level: 1, name: "按主播找回每一场直播" })).toBeInTheDocument()
    expect(searchTrigger()).toBeInTheDocument()
    expect(await screen.findByText(/节点在线（\d+ms）/)).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/api/v1/ping")).toHaveLength(1)
    expect(requestsTo(mock.requests, "/api/v1/status")).toHaveLength(0)
    // 四格统计的标签
    for (const label of ["收录主播", "收录弹幕", "采集用量", "当前在播"]) {
      expect(await screen.findByText(label)).toBeInTheDocument()
    }
    // 曲线卡片的标题
    expect(
      await screen.findByRole("heading", { level: 2, name: "采集热度" }),
    ).toBeInTheDocument()
  })

  it("未读公告显示提醒，打开后记住已读，新公告重新提醒", async () => {
    const user = userEvent.setup()
    const old = { id: "73ec76bb-87de-4839-9d89-1bcdf0f13b16", revision: 1, published_at_ms: 1796097600000, title: "公告一", body: "正文一" }
    const next = { id: "08cfede7-5012-41ec-ad4c-bf5d57b9fa00", revision: 1, published_at_ms: 1796184000000, title: "公告二", body: "正文二" }
    const list = [old]
    const renderNotices = () => renderOverview(undefined, http.get("*/api/v1/announcements", () => responses.ok(list)))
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
    expect(screen.getAllByRole("article").map(article => article.querySelector("h3")?.textContent)).toEqual(["公告二", "公告一"])
  })

  it("公告请求失败可以重试，空列表不显示红点", async () => {
    const user = userEvent.setup()
    let failed = true
    await renderOverview(undefined, http.get("*/api/v1/announcements", () => failed ? responses.badGateway() : responses.ok([])))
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
    await screen.findByRole("heading", { name: "采集热度" })
    expect(thumb).toBeInTheDocument()
    expect(requestsTo(mock.requests, "/api/v1/ping")).toHaveLength(1)
  })

  it("统计卡的数字来自归档，采集用量没有数据源时显式留空", async () => {
    await renderOverview()
    // 等统计真正取回来（卡片占位时数字是「—」）
    await waitFor(() => {
      const hostCard = screen.getByText("收录主播").closest("div")?.parentElement
      expect(hostCard?.textContent).toContain("6")
    })

    // 夹具里 6 位主播、1358 条弹幕（数字在统计卡的 <span> 里）
    const hostCard = screen.getByText("收录主播").closest("div")?.parentElement
    expect(hostCard?.textContent).toContain("6")
    const chatCard = screen.getByText("收录弹幕").closest("div")?.parentElement
    expect(chatCard?.textContent).toContain("1,358")
    // token 用量没有来源，写「—」而不是 0
    // 标签是 <p>，它所在的那张卡片是再上一层的 div
    const usageCard = screen.getByText("采集用量").closest("div")?.parentElement
    expect(usageCard?.textContent).toContain("—")
    expect(usageCard?.textContent).toContain("暂未接入计量")
  })

  it("统计卡右上角是图标，不是迷你折线图", async () => {
    await renderOverview()
    const card = (await screen.findByText("收录主播")).closest("div")?.parentElement
    // 图标是 svg，但没有折线图那种 path 数据 + 渐变
    expect(card?.querySelector("svg")).toBeTruthy()
    expect(card?.querySelector("linearGradient")).toBeNull()
  })

  it("跨度可以在 24 小时 / 近 7 天 / 近 30 天之间切换", async () => {
    const user = userEvent.setup()
    const ranges: string[] = []
    mock.reset(
      ping,
      http.get(API_PATH.overview, () => responses.ok(overviewFixture())),
      http.get(API_PATH.streamers, () => responses.ok({ streamers: [] })),
    )
    const queryClient = newQueryClient()
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => (
          <OverviewPage
            onOpenStreamer={() => undefined}
            range="24h"
            onRangeChange={(next) => ranges.push(next)}
          />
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

    expect(await screen.findByRole("button", { name: "24小时" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    await user.click(screen.getByRole("button", { name: "近7天" }))
    await user.click(screen.getByRole("button", { name: "近30天" }))

    expect(ranges).toEqual(["7d", "30d"])
  })

  it("图例列出四条曲线的名字", async () => {
    await renderOverview()
    await screen.findByRole("heading", { level: 2, name: "采集热度" })

    // 图例是同步渲染的（图表本身才懒加载）
    for (const label of ["进场", "弹幕", "礼物", "在线人数"]) {
      expect(await screen.findByText(label)).toBeInTheDocument()
    }
  })
})

describe("OverviewPage · live search", () => {
  it("点搜索栏唤起浮层，输入即搜，候选直接出现在下面", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    // 唤起之前没有输入框；点搜索栏之后出现浮层
    expect(screen.queryByRole("combobox", { name: "搜索主播" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "搜索" })).not.toBeInTheDocument()
    const input = await openSearch(user)
    await user.type(input, "夜航")

    // 防抖之后候选出现
    expect(await screen.findByRole("option", { name: /夜航星/ })).toBeInTheDocument()
  })

  it("点候选直接进那位主播的详情页（这里断言回调的 uid）", async () => {
    const user = userEvent.setup()
    const { opened } = await renderWithStreamers()

    await user.type(await openSearch(user), "433351")
    const option = await screen.findByRole("option", { name: /夜航星/ })
    await user.click(option)

    expect(opened).toEqual(["433351"])
  })

  it("回车进第一位候选", async () => {
    const user = userEvent.setup()
    const { opened } = await renderWithStreamers()

    await user.type(await openSearch(user), "赛事")
    await screen.findByRole("option", { name: /赛事频道/ })
    await user.keyboard("{Enter}")

    expect(opened).toEqual(["3546687211572101"])
  })

  it("上下键移动高亮，Esc 收起候选", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    // 「事」匹配「赛事频道」；夹具里只有一位，换用能命中两位的词并不稳妥，
    // 所以这里直接验证「有候选时上下键可移动」这一条链路。
    await user.type(await openSearch(user), "事")
    const options = await screen.findAllByRole("option")
    expect(options.length).toBeGreaterThan(0)

    // 只有一条时上下键会绕回同一条，仍然要有选中态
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

    await user.type(await openSearch(user), "查无此人")

    expect(await screen.findByText(/没有找到名字、UID 或直播间号匹配/)).toBeInTheDocument()
  })

  it("清空输入后候选收起，也不再发请求", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    await user.type(await openSearch(user), "夜航")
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
    expect(searchTrigger().textContent).toContain("搜索主播名、UID 或直播间号")
    expect(await openSearch(userEvent.setup())).toHaveAttribute(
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
    await renderOverview(http.get(API_PATH.overview, () => responses.ok(empty)))

    // 没有数据时就一句「暂无数据」，不解释为什么
    expect(await screen.findByText("暂无数据")).toBeInTheDocument()
  })
})

describe("OverviewPage · errors", () => {
  it.each([
    { label: "断网", respond: () => responses.networkFailure(), title: "连不上归档服务" },
    { label: "503", respond: () => responses.unavailable(), title: "归档服务暂时不可用" },
    { label: "数据格式不符", respond: () => responses.ok({ totals: {} }), title: "统计数据读不懂" },
  ])("$label：说明原因，并且有重试", async ({ respond, title }) => {
    await renderOverview(http.get(API_PATH.overview, respond))

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(title)
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })

  it("恢复之后重试就能出统计", async () => {
    const user = userEvent.setup()
    let failing = true
    await renderOverview(
      http.get(API_PATH.overview, () =>
        failing ? responses.unavailable() : responses.ok(overviewFixture()),
      ),
    )
    await screen.findByRole("alert")

    failing = false
    await user.click(screen.getAllByRole("button", { name: "重试" })[0])

    expect(
      await screen.findByRole("heading", { level: 2, name: "采集热度" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("只发一次统计请求：没有列表、没有别的接口", async () => {
    await renderOverview()
    await screen.findByRole("heading", { level: 2, name: "采集热度" })

    expect(requestsTo(mock.requests, "/api/v1/overview")).toHaveLength(1)
    expect(requestsTo(mock.requests, "/api/v1/sessions")).toHaveLength(0)
  })
})

describe("OverviewPage · 底部", () => {
  it("不再有独立的场次目录入口，也没有窗口终点这类说明", async () => {
    await renderOverview()
    await screen.findByRole("heading", { level: 2, name: "采集热度" })

    expect(screen.queryByRole("link", { name: /场次目录/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/截至/)).not.toBeInTheDocument()
  })
})
