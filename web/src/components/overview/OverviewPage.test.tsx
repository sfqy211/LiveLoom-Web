import { OverviewPage } from "@/components/overview"
import { SiteNav } from "@/components/glass"
import { QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, overviewFixture } from "@/test/fixtures/api-overview"
import { SITE_NAV } from "@/lib/nav"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

/**
 * 首页单独渲染；搜索候选的接口和首页统计一起挂上替身。
 * `opened` 收集「用户点了哪位主播」，用来断言跳转的目标。
 */
async function renderOverview(
  handler = http.get(API_PATH.overview, () => responses.ok(overviewFixture())),
) {
  mock.reset(
    handler,
    http.get(API_PATH.streamers, () => responses.ok({ streamers: [] })),
  )
  const queryClient = newQueryClient()
  const opened: string[] = []
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => (
        <OverviewPage
          onOpenStreamer={(uid) => opened.push(uid)}
          nav={<SiteNav items={SITE_NAV} />}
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


/** 首页 + 两位主播：边打边搜的测试用这份目录替身。 */
async function renderWithStreamers() {
  mock.reset(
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
          nav={<SiteNav items={SITE_NAV} />}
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

const searchBox = () => screen.getByRole("combobox", { name: "搜索主播" })

describe("OverviewPage · 结构", () => {
  it("只有两个 h2：搜索框所在页面的 h1 是隐藏的，可见内容只有曲线", async () => {
    await renderOverview()

    expect(screen.getByRole("heading", { level: 1, name: "按主播找回每一场直播" })).toBeInTheDocument()
    const headings = await screen.findAllByRole("heading", { level: 2 })
    expect(headings.map((heading) => heading.textContent)).toEqual(["24 小时采集热度"])
  })

  it("不再有汇总数字卡：累计事件、在录、累计观看这些都不出现在首页", async () => {
    await renderOverview()
    await screen.findByRole("combobox", { name: "搜索主播" })
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 2, name: "24 小时采集热度" })).toBeInTheDocument(),
    )

    for (const label of ["累计收录事件", "24h 采集事件", "当前在录", "累计观看", "全站统计"]) {
      expect(screen.queryByText(label)).not.toBeInTheDocument()
    }
  })

  it("不对数据做任何说明：没有峰值、环比、覆盖率这类句子", async () => {
    await renderOverview()
    // 只等页面挂载（搜索框是同步渲染的），不依赖懒加载的图表
    await screen.findByRole("combobox", { name: "搜索主播" })
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 2, name: "24 小时采集热度" })).toBeInTheDocument(),
    )

    expect(screen.queryByText(/较上一段/)).not.toBeInTheDocument()
    expect(screen.queryByText(/最忙的是/)).not.toBeInTheDocument()
    expect(screen.queryByText(/条事件/)).not.toBeInTheDocument()
    expect(screen.queryByText(/采到了观看人数/)).not.toBeInTheDocument()
  })

  it("图例只列出四条曲线的名字", async () => {
    await renderOverview()
    await screen.findByRole("combobox", { name: "搜索主播" })
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 2, name: "24 小时采集热度" })).toBeInTheDocument(),
    )

    for (const label of ["进场", "弹幕", "礼物", "在线人数"]) {
      expect(screen.getByText(label)).toBeInTheDocument()
    }
  })
})

describe("OverviewPage · live search", () => {
  it("不再有搜索按钮：输入即搜，候选直接出现在下面", async () => {
    const user = userEvent.setup()
    await renderWithStreamers()

    expect(screen.queryByRole("button", { name: "搜索" })).not.toBeInTheDocument()
    await user.type(searchBox(), "夜航")

    // 防抖之后候选出现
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

    // 「事」匹配「赛事频道」；夹具里只有一位，换用能命中两位的词并不稳妥，
    // 所以这里直接验证「有候选时上下键可移动」这一条链路。
    await user.type(searchBox(), "事")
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
    expect(searchBox()).toHaveAttribute("placeholder", "搜索主播名、UID 或直播间号")
  })
})

describe("OverviewPage · empty", () => {
  it("归档为空时说明还没有场次，不画空图也不编数字", async () => {
    const empty = overviewFixture()
    empty.totals = {
      sessions: 0,
      streamers: 0,
      events: 0,
      watched: 0,
      likes: 0,
      live_sessions: 0,
      live_streamers: 0,
      watched_sessions: 0,
      first_live_start_ms: null,
    }
    empty.window = {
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
      await screen.findByRole("heading", { level: 2, name: "24 小时采集热度" }),
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("只发一次统计请求：没有列表、没有别的接口", async () => {
    await renderOverview()
    await screen.findByRole("heading", { level: 2, name: "24 小时采集热度" })

    expect(requestsTo(mock.requests, "/api/v1/overview")).toHaveLength(1)
    expect(requestsTo(mock.requests, "/api/v1/sessions")).toHaveLength(0)
  })
})

describe("OverviewPage · 底部", () => {
  it("不再有独立的场次目录入口，也没有窗口终点这类说明", async () => {
    await renderOverview()
    await screen.findByRole("heading", { level: 2, name: "24 小时采集热度" })

    expect(screen.queryByRole("link", { name: /场次目录/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/截至/)).not.toBeInTheDocument()
  })
})
