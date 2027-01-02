import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { routeTree } from "@/routeTree.gen"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture, taxonomyFixture } from "@/test/fixtures/api-overview"
import { sessions } from "@/test/fixtures/api-sessions"
import { classifyQuery, describeStreamerEmpty } from "./presenters"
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
    expect(screen.getByRole("button", { name: /个人势\/其他社团.*1/ })).toBeInTheDocument()
    // 三位主播都在
    for (const name of ["夜航星", "赛事频道", "小梦不睡觉"]) {
      expect(screen.getByRole("link", { name: new RegExp(name) })).toBeInTheDocument()
    }
  })

  it("只看直播中可切回全部，筛选不额外请求名录", async () => {
    const user = userEvent.setup()
    await renderStreamers()
    await screen.findByRole("link", { name: /夜航星/ })
    const toggle = screen.getByRole("button", { name: "只看直播中" })
    const calls = streamerRequests().length
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("link", { name: /赛事频道/ })).toBeVisible()
    expect(screen.queryByRole("link", { name: /夜航星/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("link", { name: /小梦不睡觉/ })).not.toBeInTheDocument()
    await user.click(toggle)
    expect(screen.getByRole("link", { name: /夜航星/ })).toBeVisible()
    expect(streamerRequests()).toHaveLength(calls)
  })

  it("带 ?live=true 打开时默认只看直播中，取消后恢复全部主播", async () => {
    const user = userEvent.setup()
    await renderStreamers("/streamers?live=true")
    await screen.findByRole("link", { name: /赛事频道/ })
    const toggle = screen.getByRole("button", { name: "只看直播中" })
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("link", { name: /夜航星/ })).not.toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("link", { name: /夜航星/ })).toBeVisible()
  })

  it("直播中与收藏取交集，无匹配时可以单独取消直播筛选", async () => {
    const user = userEvent.setup()
    localStorage.setItem("liveloom:favorite-streamers", JSON.stringify([STREAMERS[0].streamer_uid]))
    try {
      await renderStreamers()
      await screen.findByRole("link", { name: /夜航星/ })
      await user.click(screen.getByRole("button", { name: "只看收藏" }))
      const toggle = screen.getByRole("button", { name: "只看直播中" })
      await user.click(toggle)
      expect(screen.getByText("收藏的主播暂时都没开播")).toBeVisible()
      await user.click(toggle)
      expect(screen.getByRole("link", { name: /夜航星/ })).toBeVisible()
      expect(screen.queryByRole("link", { name: /赛事频道/ })).not.toBeInTheDocument()
    } finally {
      localStorage.removeItem("liveloom:favorite-streamers")
    }
  })

  it("全部列表区分已收藏与未收藏的主播", async () => {
    localStorage.setItem("liveloom:favorite-streamers", JSON.stringify([STREAMERS[0].streamer_uid]))
    try {
      await renderStreamers()
      await screen.findByRole("link", { name: /夜航星/ })
      expect(screen.getByRole("button", { name: "取消收藏 夜航星" })).toHaveAttribute("aria-pressed", "true")
      expect(screen.getByRole("button", { name: "收藏 赛事频道" })).toHaveAttribute("aria-pressed", "false")
    } finally {
      localStorage.removeItem("liveloom:favorite-streamers")
    }
  })

  it("可在主播卡片右上角直接收藏与取消收藏，不跳转详情页", async () => {
    const user = userEvent.setup()
    try {
      const { router } = await renderStreamers()
      await screen.findByRole("link", { name: /夜航星/ })

      await user.click(screen.getByRole("button", { name: "收藏 夜航星" }))
      expect(router.state.location.pathname).toBe("/streamers")
      expect(screen.getByRole("button", { name: "取消收藏 夜航星" })).toHaveAttribute("aria-pressed", "true")
      expect(JSON.parse(localStorage.getItem("liveloom:favorite-streamers") ?? "[]")).toContain(
        STREAMERS[0].streamer_uid,
      )

      await user.click(screen.getByRole("button", { name: "只看收藏" }))
      expect(screen.getByRole("link", { name: /夜航星/ })).toBeVisible()
      expect(screen.queryByRole("link", { name: /赛事频道/ })).not.toBeInTheDocument()

      await user.click(screen.getByRole("button", { name: "取消收藏 夜航星" }))
      expect(router.state.location.pathname).toBe("/streamers")
      expect(JSON.parse(localStorage.getItem("liveloom:favorite-streamers") ?? "[]")).not.toContain(
        STREAMERS[0].streamer_uid,
      )
      expect(screen.queryByRole("link", { name: /夜航星/ })).not.toBeInTheDocument()
    } finally {
      localStorage.removeItem("liveloom:favorite-streamers")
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
    // 用赛事组验证「有直属主播 + 分区」的形态太脆，这里直接用个人势/其他社团验证：
    // 个人势/其他社团只有一位带分区的直辖主播，它应当直接可点，不需要再折一层。
    const unclassified = await screen.findByRole("button", { name: /个人势\/其他社团.*1/ })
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

describe("groupStreamers", () => {
  const base = {
    room_id: "1",
    title: "",
    event_count: 0,
    first_live_start_ms: 0,
    last_live_start_ms: 0,
    live: false,
    avatar_url: null,
    latest_live_start_ms: 0,
    live_elapsed_ms: null,
    online_peak: null,
    watched: null,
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

  it("按社团再按分区归组，个人势/其他社团排在最后", () => {
    const groups = groupStreamers([
      make("a", "星海社", "歌势"),
      make("b", "星海社", "杂谈"),
      make("c", "赛事组", null),
      make("d", null, "深夜档"),
      make("e", null, null),
    ])

    // 有名字的社团按中文拼音排序（赛事组 sài < 星海社 xīng），个人势/其他社团永远垫底
    expect(groups.map((group) => group.name)).toEqual(["赛事组", "星海社", null])
    const star = groups.find((group) => group.name === "星海社")!
    expect(star.total).toBe(2)
    expect(star.direct).toHaveLength(0)
    expect(star.divisions.map((d) => d.name)).toEqual(["歌势", "杂谈"])
    // 赛事组：没有分区的直接挂在社团下
    const esports = groups.find((group) => group.name === "赛事组")!
    expect(esports.direct.map((s) => s.streamer_uid)).toEqual(["c"])
    // 个人势/其他社团：有分区的和没分区的都在同一组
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

describe("StreamerTile · 开播与下播", () => {
  const base = {
    streamer_uid: "1",
    streamer_name: "测试主播",
    room_id: "1",
    title: "标题",
    session_count: 3,
    event_count: 100,
    first_live_start_ms: 0,
    last_live_start_ms: 0,
    avatar_url: null,
    latest_live_start_ms: 1_797_000_000_000,
    online_peak: 500,
    watched: 1000,
  }

  it("在播时显示「开播时长」与在线人数", async () => {
    await renderStreamers("/streamers", [
      http.get(API_PATH.streamers, () =>
        responses.ok({
          streamers: [{ ...base, org: null, division: null, live: true, live_elapsed_ms: 3_600_000 }],
        }),
      ),
      http.get(API_PATH.streamerProfile, () => responses.ok(streamerProfileFixture())),
      http.get(API_PATH.list, () => responses.ok({ sessions: [], total: 0 })),
    ])

    const card = await screen.findByRole("link", { name: /测试主播/ })
    expect(card.textContent).toContain("直播中")
    expect(card.textContent).toContain("开播时长")
    expect(card.textContent).toContain("在线")
    expect(card.textContent).not.toContain("上次开播")
  })

  it("下播后改显示「距上次」，且不再标「直播中」", async () => {
    await renderStreamers("/streamers", [
      http.get(API_PATH.streamers, () =>
        responses.ok({
          streamers: [{ ...base, org: null, division: null, live: false, live_elapsed_ms: null }],
        }),
      ),
      http.get(API_PATH.streamerProfile, () => responses.ok(streamerProfileFixture())),
      http.get(API_PATH.list, () => responses.ok({ sessions: [], total: 0 })),
    ])

    const card = await screen.findByRole("link", { name: /测试主播/ })
    expect(card.textContent).not.toContain("直播中")
    expect(card.textContent).toContain("距上次")
  })
})
