import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { http } from "msw"
import { act } from "react"
import { beforeEach } from "vitest"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { API_PATH, createApiMock, responses } from "@/test/fixtures/api-handlers"
import {
  beijingMs,
  roomChanges,
  sessionDetail,
  sessionId,
  sessions,
  UNKNOWN_SESSION_ID,
} from "@/test/fixtures/api-sessions"
import { eventPageResponse, wireDanmakuSeries, wireEventsOfEveryType } from "@/test/fixtures/api-events"
import type { SessionSummary } from "@/lib/api"
import { parseSearch, stringifySearch } from "@/lib/search-params"

const mock = createApiMock()

/**
 * 记录页面创建的 IntersectionObserver，方便测试手动触发「哨兵进入视口」。
 * setup.ts 里的替身什么都不做，虚拟列表和玻璃库都会用到观察器。
 */
const fakeObservers: Array<{ rootMargin: string; trigger: (visible: boolean) => void }> = []
const RealIntersectionObserver = window.IntersectionObserver

class RecordingIntersectionObserver {
  readonly root = null
  readonly thresholds: readonly number[] = []
  readonly rootMargin: string
  private readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void

  constructor(
    callback: (entries: Array<{ isIntersecting: boolean }>) => void,
    options?: IntersectionObserverInit,
  ) {
    this.callback = callback
    this.rootMargin = options?.rootMargin ?? ""
    fakeObservers.push({
      rootMargin: this.rootMargin,
      trigger: (visible) => this.callback([{ isIntersecting: visible }]),
    })
  }

  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}

beforeAll(() => {
  mock.listen()
  window.IntersectionObserver = RecordingIntersectionObserver as unknown as typeof IntersectionObserver
})
beforeEach(() => {
  fakeObservers.length = 0
  // 虚拟器要量行高；jsdom 全是 0，给一个固定值让前面的行按顺序渲染
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32)
  vi.stubGlobal("scrollTo", vi.fn())
})
afterEach(() => {
  mock.reset()
  vi.unstubAllGlobals()
})
afterAll(() => {
  mock.close()
  window.IntersectionObserver = RealIntersectionObserver
})

const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })

/** 页面用真实路由树打开：validateSearch、head、分类回写都在被测范围内。 */
async function openSession(entry: string) {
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

interface ServeOptions {
  summary?: SessionSummary
  events?: { events: object[]; next: string | null; total: number; truncated: boolean }
  samples?: Array<{ at_ms: number; online: number; high_energy: number }>
  changes?: typeof roomChanges
  recordings?: {
    recognition_version?: number
    subtitle_batches?: number
    analysis_reports?: number
    songs?: Array<{ start_ms: number; end_ms: number; singing_ms: number; needs_review: boolean }>
  }
}

/** 一套完整的场次数据。默认：摘要第一场、每种事件各一条、没有在线采样、没有分区变更。 */
function serveSession({
  summary = sessions[0],
  events = eventPageResponse(wireEventsOfEveryType, null, wireEventsOfEveryType.length),
  samples = [],
  changes = [],
  recordings,
}: ServeOptions = {}) {
  mock.reset(
    http.get(API_PATH.detail, () => responses.ok({ ...sessionDetail(summary), ...recordings })),
    http.get(API_PATH.events, () => responses.ok(events)),
    http.get(API_PATH.online, () => responses.ok({ session_id: summary.session_id, samples })),
    http.get(API_PATH.roomChanges, () => responses.ok({ session_id: summary.session_id, changes })),
  )
}

const requestsToPath = (suffix: string) => mock.requests.filter((url) => url.pathname.endsWith(suffix))

describe("场次详情页 · 正常", () => {
  it("同步阅读时折叠整首歌，关字幕同时收起总结", async () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(540)
    const start = sessions[0].live_start_ms
    serveSession({ recordings: {
      recognition_version: 1, subtitle_batches: 1, analysis_reports: 1,
      songs: [{ start_ms: start, end_ms: start + 90_000, singing_ms: 80_000, needs_review: false }],
    } })
    const id = sessionId(1)
    mock.server.use(
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.detail + "/subtitles", () => responses.ok({
        session_id: id, batch_count: 1, segments: [
          { start_ms: start, end_ms: start + 4000, text: "测试歌词", source: "asr" },
          { start_ms: start + 90000, end_ms: start + 95000, text: "演唱结束", source: "asr" },
        ],
      })),
      http.get(API_PATH.detail + "/analyses", () => responses.ok({ session_id: id, reports: [] })),
    )
    await openSession("/sessions/" + id)
    expect(await screen.findByText("测试歌词")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "收起演唱" }))
    expect(screen.queryByText("测试歌词")).not.toBeInTheDocument()
    expect(screen.getByText("演唱结束")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "AI 总结" }))
    fireEvent.click(screen.getByRole("button", { name: "字幕" }))
    expect(screen.queryByRole("button", { name: "AI 总结" })).not.toBeInTheDocument()
    expect(screen.getByRole("feed")).toBeInTheDocument()
    localStorage.clear()
  })

  it("点击演唱片段可以定位到开唱时的弹幕", async () => {
    const start = sessions[0].live_start_ms + 60_000
    serveSession({ recordings: {
      songs: [{ start_ms: start, end_ms: start + 90_000, singing_ms: 80_000, needs_review: true }],
    } })
    await openSession(`/sessions/${sessionId(1)}`)
    fireEvent.click(await screen.findByText("演唱片段 · 1 段"))
    fireEvent.click(screen.getByText("待确认"))
    await waitFor(() => expect(requestsToPath("/events").some(url =>
      url.searchParams.get("at_ms") === String(start))).toBe(true))
  })

  it("按需读取字幕和 AI 报告，切换内容时保留弹幕时间线", async () => {
    serveSession({ recordings: { subtitle_batches: 1, analysis_reports: 1 } })
    const id = sessionId(1)
    const start = sessions[0].live_start_ms
    mock.server.use(
      http.get(`${API_PATH.detail}/subtitles`, () => responses.ok({
        session_id: id,
        batch_count: 1,
        segments: ["欢迎回来", "开始点歌"].map((text, index) => ({
          start_ms: start + index * 1000, end_ms: start + (index + 1) * 1000, text, source: "asr",
        })),
      })),
      http.get(`${API_PATH.detail}/analyses`, () => responses.ok({
        session_id: id,
        reports: [{
          window_start_ms: start, window_end_ms: start + 60000, generated_at_ms: start + 65000,
          model: "test", provider: "local", summary: "主播征集点歌",
          highlights: [{ at_ms: start + 1000, title: "点歌时间", detail: "开放点歌" }],
          topics: ["歌回"], keywords: ["点歌"], danmaku_context_included: true, chat_tokens_used: 120,
        }],
      })),
    )
    await openSession(`/sessions/${id}`)
    const button = await screen.findByRole("button", { name: "字幕 · 1 批" })
    expect(requestsToPath("/subtitles")).toHaveLength(0)
    fireEvent.click(button)
    expect(await screen.findByText("欢迎回来")).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("搜索字幕"), { target: { value: "点歌" } })
    expect(screen.queryByText("欢迎回来")).not.toBeInTheDocument()
    expect(screen.getByText("开始点歌")).toBeInTheDocument()
    expect(requestsToPath("/analyses")).toHaveLength(0)
    fireEvent.click(screen.getByRole("button", { name: "AI 报告 · 1 份" }))
    expect(await screen.findByText("点歌时间")).toBeInTheDocument()
    expect(screen.getByText("主播征集点歌")).toBeInTheDocument()
    expect(screen.getByRole("feed", { name: "全部记录" })).toBeInTheDocument()
  })

  it("头部、数据条、时间线都按真实数据渲染，一页只有一个 h1", async () => {
    serveSession()
    await openSession(`/sessions/${sessionId(1)}`)

    // 骨架阶段有一个隐藏的 h1「直播归档」，等真实标题出现再断言
    const h1 = await screen.findByRole("heading", { level: 1, name: /周末歌回/ })
    expect(h1).toHaveTextContent("周末歌回：点歌、聊天，还有没写完的编曲")
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
    expect(screen.getByText("夜航星")).toBeInTheDocument()

    // 时间段、时长、房间号，都是北京时间
    expect(screen.getByText(/2026-12-13 18:47 – 20:38/)).toBeInTheDocument()
    expect(screen.getByText("1 小时 51 分")).toBeInTheDocument()
    expect(screen.getByText("房间号 5050")).toBeInTheDocument()

    // 数据条：事件分项、观看、点赞
    expect(screen.getByText("341")).toBeInTheDocument()
    expect(screen.getByText(/弹幕 154 · 礼物 3 · 动态 184/)).toBeInTheDocument()
    expect(screen.getByText("4.6 万")).toBeInTheDocument()
    expect(screen.getByText("4.4 万")).toBeInTheDocument()

    // 时间线渲染了事件与日期分隔，系统事件画成标记
    expect(await screen.findByRole("feed", { name: "全部记录" })).toBeInTheDocument()
    expect(screen.getByText("开播")).toBeInTheDocument()
    expect(screen.getByText("下播")).toBeInTheDocument()
    expect(screen.getByText("直播被切断")).toBeInTheDocument()

    // 外壳的 main 只有一层，页面没有自己再包
    expect(screen.getAllByRole("main")).toHaveLength(1)
  })

  it("标题按「直播标题 · 主播名 · 万象台」写到 head", async () => {
    serveSession()
    await openSession(`/sessions/${sessionId(1)}`)
    await screen.findByRole("heading", { level: 1 })
    await waitFor(() =>
      expect(document.title).toBe("周末歌回：点歌、聊天，还有没写完的编曲 · 夜航星 · 万象台"),
    )
  })

  it("顶栏的分类控件带上各栏目的数量，点击后写回 URL 并请求对应分类", async () => {
    serveSession()
    const { router } = await openSession(`/sessions/${sessionId(1)}`)
    await screen.findByRole("heading", { level: 1 })

    const tablist = await screen.findByRole("tablist", { name: "事件分类" })
    // 数量来自 event_counts；「全部」用 event_count
    expect(within(tablist).getByRole("tab", { name: "全部 341" })).toHaveAttribute("aria-selected", "true")
    expect(within(tablist).getByRole("tab", { name: "弹幕 154" })).toBeInTheDocument()
    expect(within(tablist).getByRole("tab", { name: "礼物 3" })).toBeInTheDocument()
    expect(within(tablist).getByRole("tab", { name: "动态 184" })).toBeInTheDocument()

    // 分段控件按轨道宽度换算点击位置；jsdom 没有布局，得给它一个宽度
    Object.defineProperty(tablist, "clientWidth", { value: 400, configurable: true })
    within(tablist).getByRole("tab", { name: "礼物 3" }).click()

    await waitFor(() => expect(router.state.location.search).toEqual({ category: "gift" }))
    await waitFor(() =>
      expect(
        requestsToPath("/events").some((url) => url.searchParams.get("category") === "gift"),
      ).toBe(true),
    )
  })

  it("非法分类降级成全部，不会发带非法参数的请求", async () => {
    serveSession()
    const { router } = await openSession(`/sessions/${sessionId(1)}?category=whatever`)
    await screen.findByRole("heading", { level: 1 })

    expect(router.state.location.search).toEqual({})
    expect(await screen.findByRole("tab", { name: "全部 341" })).toHaveAttribute("aria-selected", "true")
    const requested = requestsToPath("/events")
    expect(requested.length).toBeGreaterThan(0)
    expect(requested.every((url) => url.searchParams.has("category") === false)).toBe(true)
  })
})

describe("场次详情页 · 边界", () => {
  it("进行中的场次显示「记录至」和「进行中」，不显示下播时间", async () => {
    serveSession({ summary: sessions[1] })
    await openSession(`/sessions/${sessionId(2)}`)

    await screen.findByRole("heading", { level: 1, name: /FURIA vs NaVi/ })
    expect(screen.getByText("进行中")).toBeInTheDocument()
    expect(screen.getByText(/记录至 21:18/)).toBeInTheDocument()
    expect(screen.queryByText("已结束")).not.toBeInTheDocument()
  })

  it("可选字段缺失时显示「—」", async () => {
    serveSession({ summary: sessions[4] })
    await openSession(`/sessions/${sessionId(5)}`)

    await screen.findByRole("heading", { level: 1, name: /12月13日的歌回/ })
    // 观看、点赞都没采到
    expect(screen.getAllByText("—")).toHaveLength(2)
  })

  it("真实的 0 照常显示，不当成缺失", async () => {
    serveSession({ summary: sessions[2] })
    await openSession(`/sessions/${sessionId(3)}`)

    await screen.findByRole("heading", { level: 1, name: /打AI试试看/ })
    expect(screen.getByText("0")).toBeInTheDocument()
    expect(screen.queryByText("—")).not.toBeInTheDocument()
  })

  it("超长标题完整渲染，不会被截断成省略号", async () => {
    serveSession({ summary: sessions[4] })
    await openSession(`/sessions/${sessionId(5)}`)

    const h1 = await screen.findByRole("heading", { level: 1, name: new RegExp("^【12月13日的歌回】") })
    expect(h1.textContent).toBe(sessions[4].title)
    expect(h1.className).toContain("break-words")
  })

  it("没有在线采样时给一行说明，不画空图", async () => {
    serveSession()
    await openSession(`/sessions/${sessionId(1)}`)

    expect(await screen.findByText("这场直播没有记录在线人数。")).toBeInTheDocument()
    expect(document.querySelector(".recharts-wrapper")).toBeNull()
  })

  it("只有一个采样点时只给文字，不画图", async () => {
    serveSession({ samples: [{ at_ms: beijingMs("2026-12-13", "19:10:00"), online: 3200, high_energy: 3100 }] })
    await openSession(`/sessions/${sessionId(1)}`)

    expect(await screen.findByText(/只记录到 1 个采样点：19:10 在线 3,200 人。/)).toBeInTheDocument()
    expect(document.querySelector(".recharts-wrapper")).toBeNull()
  })

  it("有多个采样点时给出文字等价信息：峰值及出现时间、采样点数", async () => {
    serveSession({
      samples: [
        { at_ms: beijingMs("2026-12-13", "19:10:00"), online: 3200, high_energy: 3100 },
        { at_ms: beijingMs("2026-12-13", "19:20:00"), online: 4800, high_energy: 4600 },
        { at_ms: beijingMs("2026-12-13", "19:30:00"), online: 4100, high_energy: 3900 },
      ],
    })
    await openSession(`/sessions/${sessionId(1)}`)

    expect(
      await screen.findByText(/峰值在线 4,800，出现在 19:20；高能用户峰值 4,600（19:20）。共 3 个采样点/),
    ).toBeInTheDocument()
  })

  it("没有分区变更时整张卡片不渲染", async () => {
    serveSession()
    await openSession(`/sessions/${sessionId(1)}`)
    await screen.findByRole("heading", { level: 1, name: /周末歌回/ })
    expect(screen.queryByRole("heading", { name: "标题与分区变更" })).not.toBeInTheDocument()
  })

  it("分区变更按顺序列出，缺失的分区写明未记录", async () => {
    serveSession({ changes: roomChanges })
    await openSession(`/sessions/${sessionId(1)}`)

    expect(await screen.findByRole("heading", { name: "标题与分区变更" })).toBeInTheDocument()
    expect(screen.getByText("周末歌回")).toBeInTheDocument()
    expect(screen.getByText("唱见电台 / 电台")).toBeInTheDocument()
    expect(screen.getByText("分区未记录")).toBeInTheDocument()
    // B 站不下发变更时间，页面上明确说明只有顺序
    expect(screen.getByText(/只按先后顺序列出/)).toBeInTheDocument()
  })

  it("分类下 0 条事件时说明「这个分类下没有记录」，并给回全部的出口", async () => {
    serveSession({ events: eventPageResponse([], null, 0) })
    const { router } = await openSession(`/sessions/${sessionId(1)}?category=gift`)

    expect(await screen.findByRole("heading", { level: 2, name: "这个分类下没有礼物记录" })).toBeInTheDocument()
    screen.getByRole("button", { name: "查看全部记录" }).click()
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })

  it("整场 0 条事件时说明这场没有记录", async () => {
    serveSession({ events: eventPageResponse([], null, 0) })
    await openSession(`/sessions/${sessionId(1)}`)

    expect(await screen.findByRole("heading", { level: 2, name: "这场直播没有记录到任何内容" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "查看全部记录" })).not.toBeInTheDocument()
  })
})

describe("场次详情页 · 找不到与错误", () => {
  it("路径不是合法 UUID 时直接显示找不到，不请求服务端", async () => {
    serveSession()
    await openSession("/sessions/not-a-uuid")

    expect(await screen.findByRole("heading", { level: 1, name: "找不到这场直播" })).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "浏览归档目录" })).toBeInTheDocument()
    expect(mock.requests).toHaveLength(0)
  })

  it("服务端 404 时显示找不到，并且不再去请求事件、在线、分区", async () => {
    mock.reset(
      http.get(API_PATH.detail, () => responses.notFound()),
      http.get(API_PATH.events, () => responses.ok(eventPageResponse([], null, 0))),
      http.get(API_PATH.online, () => responses.ok({ session_id: UNKNOWN_SESSION_ID, samples: [] })),
      http.get(API_PATH.roomChanges, () => responses.ok({ session_id: UNKNOWN_SESSION_ID, changes: [] })),
    )
    await openSession(`/sessions/${UNKNOWN_SESSION_ID}`)

    expect(await screen.findByRole("heading", { level: 1, name: "找不到这场直播" })).toBeInTheDocument()
    expect(requestsToPath("/events")).toHaveLength(0)
    expect(requestsToPath("/online")).toHaveLength(0)
    expect(requestsToPath("/room-changes")).toHaveLength(0)
  })

  it.each([
    { label: "断网", handler: () => responses.networkFailure(), title: "没能连上归档服务" },
    { label: "502", handler: () => responses.badGateway(), title: "归档服务出了点问题" },
    { label: "数据格式不符", handler: () => responses.ok({ nope: true }), title: "归档数据读不出来" },
  ])("$label：说明原因并给重试", async ({ handler, title }) => {
    mock.reset(http.get(API_PATH.detail, handler))
    await openSession(`/sessions/${sessionId(1)}`)

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(title)
    expect(screen.getByRole("button", { name: "重试" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { level: 1, name: "找不到这场直播" })).not.toBeInTheDocument()
  })

  it("重试之后恢复，页面回到正常内容", async () => {
    let failing = true
    mock.reset(
      http.get(API_PATH.detail, () =>
        failing ? responses.badGateway() : responses.ok(sessionDetail(sessions[0])),
      ),
      http.get(API_PATH.events, () => responses.ok(eventPageResponse(wireDanmakuSeries(2), null, 2))),
      http.get(API_PATH.online, () => responses.ok({ session_id: sessions[0].session_id, samples: [] })),
      http.get(API_PATH.roomChanges, () => responses.ok({ session_id: sessions[0].session_id, changes: [] })),
    )
    await openSession(`/sessions/${sessionId(1)}`)

    const alert = await screen.findByRole("alert")
    failing = false
    within(alert).getByRole("button", { name: "重试" }).click()

    expect(await screen.findByRole("heading", { level: 1, name: /周末歌回/ })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})

describe("场次详情页 · 时间线分页", () => {
  it("哨兵进入视口时请求下一页，新事件接在后面", async () => {
    const first = wireDanmakuSeries(3)
    // 第二页的 id 必须和第一页不同：数据层会按 id 去掉跨页重叠
    const second = wireDanmakuSeries(2, 1_797_159_100).map((event, index) => ({
      ...event,
      content: `第 ${index + 4} 条`,
      id: `dm-page2-${index}`,
    }))
    let page = 0
    mock.reset(
      http.get(API_PATH.detail, () => responses.ok(sessionDetail(sessions[0]))),
      http.get(API_PATH.events, () => {
        page += 1
        const last = first.at(-1)!
        return responses.ok(
          page === 1
            ? eventPageResponse(first, `${last.timestamp * 1000}:${last.id}`, 5)
            : eventPageResponse(second, null, 5),
        )
      }),
      http.get(API_PATH.online, () => responses.ok({ session_id: sessions[0].session_id, samples: [] })),
      http.get(API_PATH.roomChanges, () => responses.ok({ session_id: sessions[0].session_id, changes: [] })),
    )

    await openSession(`/sessions/${sessionId(1)}`)
    expect(await screen.findByText("第 1 条")).toBeInTheDocument()
    // 第一页只有 3 条，还没到底
    expect(requestsToPath("/events")).toHaveLength(1)

    // jsdom 没有布局，哨兵永远不可见；驱动观察器的回调，模拟它进入视口
    const sentinel = fakeObservers.filter((observer) => observer.rootMargin.includes("800px")).at(-1)
    expect(sentinel).toBeDefined()
    await act(async () => sentinel?.trigger(true))

    expect(await screen.findByText("第 4 条")).toBeInTheDocument()
    expect(await screen.findByText("第 5 条")).toBeInTheDocument()
    expect(requestsToPath("/events")).toHaveLength(2)
    expect(requestsToPath("/events")[1].searchParams.get("after")).toBe(
      `${first.at(-1)!.timestamp * 1000}:${first.at(-1)!.id}`,
    )
    // 到底之后给收尾提示
    expect(await screen.findByText("已经到最后了")).toBeInTheDocument()
  })
})
