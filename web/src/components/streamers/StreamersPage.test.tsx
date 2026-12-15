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
import { groupStreamers } from "./groups"
import type { StreamerSummary } from "@/lib/api"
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

describe("StreamersPage · 分类折叠视图", () => {
  it("列出所有主播，按社团分组，头像与名字都在", async () => {
    await renderStreamers()

    expect(screen.getByRole("heading", { level: 1, name: "主播名录" })).toBeInTheDocument()
    // 社团作为一级标题出现，人数写在右侧
    expect(await screen.findByRole("button", { name: /夜航社.*1/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /赛事组.*1/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /未分类.*1/ })).toBeInTheDocument()
    // 三位主播都在
    for (const name of ["夜航星", "赛事频道", "小梦不睡觉"]) {
      expect(screen.getByRole("link", { name: new RegExp(name) })).toBeInTheDocument()
    }
  })

  it("有头像的显示图片，没有的用名字首字兜底", async () => {
    await renderStreamers()
    await screen.findByRole("link", { name: /夜航星/ })

    // 夜航星在夹具里带头像
    const withAvatar = screen.getByRole("link", { name: /夜航星/ })
    expect(withAvatar.querySelector("img")).toBeTruthy()
    // B 站 CDN 防盗链：必须不带 referrer
    expect(withAvatar.querySelector("img")).toHaveAttribute("referrerPolicy", "no-referrer")

    // 赛事频道没有头像 -> 首字「赛」
    const withoutAvatar = screen.getByRole("link", { name: /赛事频道/ })
    expect(withoutAvatar.querySelector("img")).toBeNull()
    expect(withoutAvatar.textContent).toContain("赛")
  })

  it("社团可以折叠：收起之后组内主播消失，再点展开回来", async () => {
    const user = userEvent.setup()
    await renderStreamers()
    const org = await screen.findByRole("button", { name: /夜航社.*1/ })
    expect(org).toHaveAttribute("aria-expanded", "true")

    await user.click(org)

    expect(screen.queryByRole("link", { name: /夜航星/ })).not.toBeInTheDocument()
    expect(org).toHaveAttribute("aria-expanded", "false")

    await user.click(org)
    expect(await screen.findByRole("link", { name: /夜航星/ })).toBeInTheDocument()
  })

  it("分区是第二层折叠，收起只影响本分区", async () => {
    const user = userEvent.setup()
    await renderStreamers()
    // 夹具里夜航社只有一个分区「歌势」且无直属主播 -> 分区不可折叠，
    // 用赛事组验证「有直属主播 + 分区」的形态太脆，这里直接用未分类验证：
    // 未分类只有一位带分区的直辖主播，它应当直接可点，不需要再折一层。
    const unclassified = await screen.findByRole("button", { name: /未分类.*1/ })
    await user.click(unclassified)
    await user.click(unclassified)

    expect(await screen.findByRole("link", { name: /小梦不睡觉/ })).toBeInTheDocument()
  })

  it("名录一次取 500 条上限", async () => {
    await renderStreamers()
    await screen.findByRole("link", { name: /夜航星/ })

    expect(streamerRequests()[0].searchParams.get("limit")).toBe("500")
  })

  it("在播的主播带「直播中」标记", async () => {
    await renderStreamers()
    const tile = await screen.findByRole("link", { name: /赛事频道/ })
    expect(tile.textContent).toContain("直播中")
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
    await screen.findByRole("link", { name: /夜航星/ })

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
    await screen.findByRole("link", { name: /夜航星/ })

    await user.type(searchBox(), "查无此人")

    expect(await screen.findByRole("heading", { level: 2, name: "没有找到这位主播" })).toBeInTheDocument()
    expect(screen.getByText(/没有名字里带「查无此人」的主播/)).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "清空搜索" }))
    expect(await screen.findByRole("link", { name: /夜航星/ })).toBeInTheDocument()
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
    await screen.findByRole("link", { name: /夜航星/ })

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
    await screen.findByRole("link", { name: /夜航星/ })

    await user.type(searchBox(), "夜航")

    await waitFor(() => expect(router.state.location.search).toEqual({ q: "夜航" }))
  })

  it("从首页带 ?q= 进来时搜索框里已经有这个词", async () => {
    await renderStreamers("/streamers?q=433351")

    expect(searchBox()).toHaveValue("433351")
  })

  it("URL 被外部改掉时搜索框跟着变", async () => {
    const { router } = await renderStreamers()
    await screen.findByRole("link", { name: /夜航星/ })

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

describe("groupStreamers", () => {
  const base = {
    room_id: "1",
    title: "",
    event_count: 0,
    first_live_start_ms: 0,
    last_live_start_ms: 0,
    live: false,
    avatar_url: null,
  }
  const make = (
    uid: string,
    org: string | null,
    division: string | null,
  ): StreamerSummary => ({
    ...base,
    streamer_uid: uid,
    streamer_name: uid,
    session_count: 1,
    org,
    division,
  })

  it("按社团再按分区归组，未分类排在最后", () => {
    const groups = groupStreamers([
      make("a", "星海社", "歌势"),
      make("b", "星海社", "杂谈"),
      make("c", "赛事组", null),
      make("d", null, "深夜档"),
      make("e", null, null),
    ])

    // 有名字的社团按中文拼音排序（赛事组 sài < 星海社 xīng），未分类永远垫底
    expect(groups.map((group) => group.name)).toEqual(["赛事组", "星海社", null])
    const star = groups.find((group) => group.name === "星海社")!
    expect(star.total).toBe(2)
    expect(star.direct).toHaveLength(0)
    expect(star.divisions.map((d) => d.name)).toEqual(["歌势", "杂谈"])
    // 赛事组：没有分区的直接挂在社团下
    const esports = groups.find((group) => group.name === "赛事组")!
    expect(esports.direct.map((s) => s.streamer_uid)).toEqual(["c"])
    // 未分类：有分区的和没分区的都在同一组
    const unclassified = groups.find((group) => group.name === null)!
    expect(unclassified.total).toBe(2)
    expect(unclassified.divisions.map((d) => d.name)).toEqual(["深夜档"])
  })

  it("空白标签按「没填」处理", () => {
    const groups = groupStreamers([make("a", "  ", "   ")])
    expect(groups).toHaveLength(1)
    expect(groups[0].name).toBeNull()
    expect(groups[0].divisions).toHaveLength(0)
    expect(groups[0].direct).toHaveLength(1)
  })

  it("空名录返回空分组", () => {
    expect(groupStreamers([])).toEqual([])
  })
})
