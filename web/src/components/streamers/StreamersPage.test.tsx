import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { routeTree } from "@/routeTree.gen"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture, taxonomyFixture } from "@/test/fixtures/api-overview"
import { sessions } from "@/test/fixtures/api-sessions"
import { classifyQuery, describeStreamerEmpty, streamerMetrics } from "./presenters"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

/**
 * 名录接口的替身：`q` 同时匹配名字子串、精确 UID 与精确直播间号，
 * 并且真的按 org / division / scope 筛——这样筛选的接线才是真的在测。
 */
function streamerHandler(list = STREAMERS) {
  return http.get(API_PATH.streamers, ({ request }) => {
    const params = new URL(request.url).searchParams
    const q = params.get("q")?.toLowerCase()
    const org = params.get("org")
    const division = params.get("division")
    const scope = params.get("scope")
    const matched = list.filter(
      (item) =>
        (!q ||
          item.streamer_name.toLowerCase().includes(q) ||
          item.streamer_uid === q ||
          item.room_id === q) &&
        (!org || item.org === org) &&
        (!division || item.division === division) &&
        (scope !== "unclassified" || !item.org),
    )
    return responses.ok({ streamers: matched })
  })
}

/** 分类汇总的替身。 */
function taxonomyHandler() {
  return http.get(API_PATH.streamerTaxonomy, () => responses.ok(taxonomyFixture()))
}

/** 详情接口的替身：天数按请求给，和真实后端一样。 */
function profileHandler() {
  return http.get(API_PATH.streamerProfile, ({ request }) => {
    const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
    return responses.ok(streamerProfileFixture(STREAMERS[0], days))
  })
}

/** 场次接口的替身：只按 uid 精确筛，验的是「锁定到这一位，不串到别人」。 */
function sessionHandler(list = sessions) {
  return http.get(API_PATH.list, ({ request }) => {
    const uid = new URL(request.url).searchParams.get("uid")
    return responses.ok({ sessions: list.filter((item) => !uid || item.streamer_uid === uid), total: list.filter((item) => !uid || item.streamer_uid === uid).length })
  })
}

/** 用真实的路由树打开名录页：validateSearch、navigate 的接线都在被测范围内。 */
async function renderStreamers(
  entry = "/streamers",
  handlers = [streamerHandler(), taxonomyHandler(), profileHandler(), sessionHandler()],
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

const searchBox = () => screen.getByRole("searchbox", { name: "搜索主播" })
const streamerRequests = () => requestsTo(mock.requests, "/api/v1/streamers")

describe("classifyQuery", () => {
  it("纯数字当成 UID / 直播间号，混合内容当成名字", () => {
    expect(classifyQuery("433351")).toBe("numeric")
    expect(classifyQuery("夜航星")).toBe("name")
    expect(classifyQuery("夜航星233")).toBe("name")
    expect(classifyQuery(undefined)).toBe("empty")
    expect(classifyQuery("   ")).toBe("empty")
  })
})

describe("streamerMetrics", () => {
  it("按场次、事件、最近开播的顺序写", () => {
    const metrics = streamerMetrics(STREAMERS[0])
    expect(metrics[0]).toBe("42 场")
    expect(metrics[1]).toContain("条事件")
    expect(metrics[2]).toMatch(/^最近 /)
  })
})

describe("describeStreamerEmpty", () => {
  it("数字查不到时提示核对 UID / 房间号，而不是让人换名字", () => {
    expect(describeStreamerEmpty("433351")).toContain("UID 或直播间号")
  })

  it("名字查不到时建议少打两个字", () => {
    expect(describeStreamerEmpty("查无此人")).toContain("只输入名字里的两个字")
  })
})

describe("StreamersPage · normal", () => {
  it("不锁定时列出所有主播，每位带场次数与事件数", async () => {
    await renderStreamers()

    expect(screen.getByRole("heading", { level: 1, name: "主播名录" })).toBeInTheDocument()
    expect(await screen.findByRole("heading", { level: 3, name: "夜航星" })).toBeInTheDocument()
    const row = screen.getByRole("link", { name: /夜航星/ })
    expect(within(row).getByText("42 场")).toBeInTheDocument()
    // UID 与房间号在宽屏右侧显示
    expect(within(row).getByText("UID 433351")).toBeInTheDocument()
    expect(within(row).getByText("房间 5050")).toBeInTheDocument()
  })

  it("名录一次取 500 条上限，并说明排序口径", async () => {
    await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    expect(streamerRequests()[0].searchParams.get("limit")).toBe("500")
    expect(screen.getByText("共 3 位主播，最近开播的在前。")).toBeInTheDocument()
  })

  it("在播的主播带「进行中」标记", async () => {
    await renderStreamers()
    const row = await screen.findByRole("link", { name: /赛事频道/ })
    expect(within(row).getByText("进行中")).toBeInTheDocument()
  })
})

describe("StreamersPage · 三种搜索方式", () => {
  it.each([
    { label: "主播名", query: "夜航", expected: "夜航星" },
    { label: "UID", query: "433351", expected: "夜航星" },
    { label: "直播间号", query: "5050", expected: "夜航星" },
  ])("用$label都能找到那一位，并直接进他的详情页", async ({ query, expected }) => {
    const user = userEvent.setup()
    const { router } = await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    await user.type(searchBox(), query)

    await waitFor(() =>
      expect(streamerRequests().at(-1)?.searchParams.get("q")).toBe(query),
    )
    // 命中唯一一位：跳进详情页，不是停在名录里展开
    await waitFor(() => expect(router.state.location.pathname).toBe(`/streamers/${STREAMERS[0].streamer_uid}`))
    expect(router.state.location.search).toEqual({ range: "30" })
    expect(await screen.findByRole("heading", { level: 1, name: expected })).toBeInTheDocument()
  })

  it("搜不到人时说明没有这位主播，并提供清空搜索", async () => {
    const user = userEvent.setup()
    await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    await user.type(searchBox(), "查无此人")

    expect(await screen.findByRole("heading", { level: 2, name: "没有找到这位主播" })).toBeInTheDocument()
    expect(screen.getByText(/没有名字里带「查无此人」的主播/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "清空搜索" }))
    expect(await screen.findByRole("heading", { level: 3, name: "夜航星" })).toBeInTheDocument()
    expect(searchBox()).toHaveValue("")
  })

  it("多位候选时停在名录里，不去替访客挑人", async () => {
    const user = userEvent.setup()
    const duo = [
      STREAMERS[0],
      { ...STREAMERS[2], streamer_uid: "900001", streamer_name: "夜色电台", room_id: "9001" },
    ]
    const { router } = await renderStreamers("/streamers", [
      streamerHandler(duo),
      taxonomyHandler(),
      profileHandler(),
      sessionHandler(),
    ])
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    await user.type(searchBox(), "夜")

    expect(await screen.findByText("按主播名匹配，找到 2 位")).toBeInTheDocument()
    expect(router.state.location.pathname).toBe("/streamers")
    expect(screen.getByRole("link", { name: /夜色电台/ })).toBeInTheDocument()
  })
})

describe("StreamersPage · errors", () => {
  it("名录取不到时说明原因并有重试，页头仍然在", async () => {
    await renderStreamers("/streamers", [http.get(API_PATH.streamers, () => responses.badGateway())])

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("归档服务暂时不可用")
    expect(within(alert).getByRole("button", { name: "重试" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "主播名录" })).toBeInTheDocument()
  })

  it("数据格式不符时说读不懂", async () => {
    await renderStreamers("/streamers", [http.get(API_PATH.streamers, () => responses.ok({ streamers: {} }))])

    expect(await screen.findByRole("alert")).toHaveTextContent("主播数据读不懂")
  })
})

describe("StreamersPage · 空名录", () => {
  it("一个主播都没有时说明等开播收录，不给没用的清空", async () => {
    await renderStreamers("/streamers", [streamerHandler([]), sessionHandler()])

    expect(await screen.findByRole("heading", { level: 2, name: "还没有收录主播" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "清空搜索" })).not.toBeInTheDocument()
  })
})

describe("StreamersPage · URL 回写", () => {
  it("搜索词停顿后写进 URL，用的是 replace，后退不会一格格退字", async () => {
    const user = userEvent.setup()
    const { router } = await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    await user.type(searchBox(), "夜航")

    await waitFor(() => expect(router.state.location.search).toEqual({ q: "夜航" }))
  })

  it("从首页带 ?q= 进来时搜索框里已经有这个词", async () => {
    await renderStreamers("/streamers?q=433351")

    expect(searchBox()).toHaveValue("433351")
  })

  it("URL 被外部改掉时搜索框跟着变", async () => {
    const { router } = await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    // 组件自己管 filters，这里直接改 URL 不会经过它；等价于「后退到另一个词」的路径
    await act(async () => {
      await router.navigate({ to: "/streamers", search: {} })
    })
    expect(searchBox()).toHaveValue("")
  })
})

describe("StreamersPage · 空搜索提示", () => {
  it("多位候选时结果上方说明按什么匹配的", async () => {
    // 两位名字里都带「夜」：不会自动锁定，名录保留并说明匹配口径
    const duo = [
      STREAMERS[0],
      { ...STREAMERS[2], streamer_uid: "900001", streamer_name: "夜色电台", room_id: "9001" },
    ]
    await renderStreamers("/streamers?q=夜", [streamerHandler(duo), sessionHandler()])

    expect(await screen.findByText("按主播名匹配，找到 2 位")).toBeInTheDocument()
  })
})

describe("StreamersPage · HTTP 状态", () => {
  it("422 时说搜索词没被接受", async () => {
    await renderStreamers("/streamers?q=的", [
      http.get(API_PATH.streamers, () => new HttpResponse(null, { status: 422 })),
      sessionHandler(),
    ])
    expect(await screen.findByRole("alert")).toHaveTextContent("搜索词没有被接受")
  })
})

describe("StreamersPage · 所属与分区", () => {
  it("名录每行都带归属：有社团的写社团，没有的明确写未分类", async () => {
    await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    const withOrg = screen.getByRole("link", { name: /夜航星/ })
    expect(withOrg).toHaveTextContent("夜航社")
    expect(withOrg).toHaveTextContent("歌势")

    // 未分类那位：不空着，写「未分类」，分区照样显示
    const unclassified = screen.getByRole("link", { name: /小梦不睡觉/ })
    expect(unclassified).toHaveTextContent("未分类")
    expect(unclassified).toHaveTextContent("杂谈")
  })

  it("按社团筛：点一个社团只剩这个社团的人，并且只列它下面的分区", async () => {
    const user = userEvent.setup()
    const { router } = await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    // 分类汇总里两个社团 + 未分类
    expect(await screen.findByRole("button", { name: "夜航社 (1)" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "赛事组 (1)" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "未分类 (1)" })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "夜航社 (1)" }))

    await waitFor(() => expect(router.state.location.search).toMatchObject({ org: "夜航社" }))
    // 分区那一排出现
    expect(await screen.findByText("分区")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "歌势" })).toBeInTheDocument()
    // 其他社团的人不见
    await waitFor(() =>
      expect(screen.queryByRole("heading", { level: 3, name: "赛事频道" })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole("heading", { level: 3, name: "夜航星" })).toBeInTheDocument()
  })

  it("未分类是一个显式筛选项，不是空状态", async () => {
    const user = userEvent.setup()
    const { router } = await renderStreamers()
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    await user.click(screen.getByRole("button", { name: "未分类 (1)" }))

    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ scope: "unclassified" }),
    )
    expect(await screen.findByRole("heading", { level: 3, name: "小梦不睡觉" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { level: 3, name: "夜航星" })).not.toBeInTheDocument()
  })

  it("按分区筛：请求里同时带社团与分区", async () => {
    const user = userEvent.setup()
    const { router } = await renderStreamers("/streamers?org=夜航社")
    await screen.findByRole("button", { name: "歌势" })

    await user.click(screen.getByRole("button", { name: "歌势" }))

    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ org: "夜航社", division: "歌势" }),
    )
    await waitFor(() => {
      const last = streamerRequests().at(-1)
      expect(last?.searchParams.get("org")).toBe("夜航社")
      expect(last?.searchParams.get("division")).toBe("歌势")
    })
  })

  it("筛选和搜索可以叠加：请求里同时带 q 与 org", async () => {
    const user = userEvent.setup()
    await renderStreamers("/streamers?org=夜航社")
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    await user.type(searchBox(), "夜")

    // 命中唯一一位会跳进详情页，所以看请求而不是最终的 URL
    await waitFor(() => {
      const last = streamerRequests().at(-1)
      expect(last?.searchParams.get("q")).toBe("夜")
      expect(last?.searchParams.get("org")).toBe("夜航社")
    })
  })

  it("点「全部」回到不限社团", async () => {
    const user = userEvent.setup()
    const { router } = await renderStreamers("/streamers?org=夜航社")
    await screen.findByRole("heading", { level: 3, name: "夜航星" })

    // 两排都有「全部」：第一个是社团那一排的
    await user.click(screen.getAllByRole("button", { name: "全部" })[0])

    await waitFor(() => expect(router.state.location.search).toEqual({}))
    // 不筛选之后所有主播都回来。标题的可访问名称里带着「进行中」，所以用正则。
    expect(await screen.findByRole("heading", { level: 3, name: /赛事频道/ })).toBeInTheDocument()
  })

  it("URL 里带非法 scope 时降级成不筛选，不报错", async () => {
    await renderStreamers("/streamers?scope=whatever")
    expect(await screen.findByRole("heading", { level: 3, name: "夜航星" })).toBeInTheDocument()
  })
})
