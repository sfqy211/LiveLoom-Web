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
import { IDENTIFICATIONS } from "@/test/fixtures/api-songbook"
import type { Identification, SessionSummary } from "@/lib/api"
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
  localStorage.removeItem("liveloom.reader.v1.guest")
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
    heat?: Array<{
      category: string; first_ms: number; count: number
      chats?: number; entries?: number; likes?: number; spend_milli_yuan?: number
    }>
    recognition_version?: number
    subtitle_batches?: number
    analysis_reports?: number
    songs?: Array<{
      start_ms: number
      end_ms: number
      singing_ms: number
      needs_review: boolean
      title_guess?: string
      performance_type?: string
      identification?: Identification
    }>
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
  it("顶部通栏仅将封面作为背景层渲染，不再在标题旁显示独立封面", async () => {
    const summary = sessions[0]
    serveSession({ summary })
    await openSession("/sessions/" + summary.session_id)
    const heading = await screen.findByRole("heading", { level: 1, name: summary.title })
    const stage = heading.closest("section")
    expect(stage).toHaveClass("immersive-stage--session")
    const imgs = Array.from(stage?.querySelectorAll("img") ?? [])
    expect(imgs.length).toBeGreaterThanOrEqual(1)
    expect(imgs.every((img) => img.closest(".immersive-stage__backdrop, .immersive-stage__ambient") !== null)).toBe(true)
  })

  it("消费、进场、累计点赞和弹幕只在总数据中展示一次", async () => {
    const summary = { ...sessions[0], likes: 68431 }
    const heat = [
      { category: "chat", first_ms: summary.live_start_ms, count: 154, chats: 154, entries: 0, likes: 0, spend_milli_yuan: 0 },
      { category: "gift", first_ms: summary.live_start_ms, count: 3, chats: 0, entries: 0, likes: 0, spend_milli_yuan: 1519500 },
      { category: "activity", first_ms: summary.live_start_ms, count: 184, chats: 0, entries: 184, likes: 0, spend_milli_yuan: 0 },
    ]
    serveSession({ summary, recordings: { heat } })
    await openSession("/sessions/" + summary.session_id)
    const stats = await screen.findByRole("region", { name: "总数据" })
    for (const value of ["¥1,519.50", "184", "68,431", "154"]) {
      expect(within(stats).getByText(value)).toBeInTheDocument()
      expect(screen.getAllByText(value)).toHaveLength(1)
    }
    expect(screen.queryByText("全场统计")).not.toBeInTheDocument()
    expect(screen.queryByText("筛选统计")).not.toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "弹幕" })).toBeInTheDocument()
    expect(within(stats).queryByText("点赞")).not.toBeInTheDocument()
    expect(within(stats).getByText("累计点赞")).toBeInTheDocument()
  })

  it.each([false, true])("滚动驱动合并图游标，不重新定位或拉取事件（同步阅读 %s）", async linked => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(160)
    const summary = sessions[0]
    const start = summary.live_start_ms
    const events = wireDanmakuSeries(40, start / 1000)
      .map((event, index) => ({ ...event, timestamp: event.timestamp + index * 59 }))
    const heat = events.map((event, index) => ({ category: "chat", first_ms: event.timestamp * 1000, count: index + 1 }))
    const samples = heat.map((bar, i) => ({ at_ms: bar.first_ms, online: 500 + i, high_energy: 500 + i }))
    serveSession({
      samples, events: eventPageResponse(events, null, events.length),
      recordings: { heat, recognition_version: 1, subtitle_batches: linked ? 1 : 0, analysis_reports: 0 },
    })
    mock.server.use(
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.detail + "/subtitles", () => responses.ok({
        session_id: summary.session_id, batch_count: 1,
        segments: [{ start_ms: start, end_ms: start + 1000, text: "开场对白", source: "asr" }],
      })),
    )
    await openSession("/sessions/" + summary.session_id)
    const track = await screen.findByRole("slider", { name: "按弹幕热度定位记录" })
    const feed = await screen.findByRole("feed")
    expect(linked ? feed : feed.parentElement).not.toHaveClass("overflow-y-auto")
    await waitFor(() => expect(track).toHaveAttribute("aria-valuetext", expect.stringContaining("在线 500")))
    expect(track.querySelectorAll("svg path")).toHaveLength(1)
    const marker = track.querySelector<HTMLElement>("span[style*='left:']")
    const initialPosition = marker?.style.left
    const calls = requestsToPath("/events").length
    vi.stubGlobal("scrollY", 360)
    fireEvent.scroll(window)
    await waitFor(() => expect(Number(track.getAttribute("aria-valuenow"))).toBeGreaterThan(0))
    expect(marker?.style.left).not.toEqual(initialPosition)
    const index = Number(track.getAttribute("aria-valuenow"))
    expect(track.getAttribute("aria-valuetext")).toContain("在线 " + (500 + index))
    vi.stubGlobal("scrollY", 0)
    fireEvent.scroll(window)
    await waitFor(() => expect(track).toHaveAttribute("aria-valuenow", "0"))
    expect(requestsToPath("/events")).toHaveLength(calls)
    expect(requestsToPath("/online")).toHaveLength(1)
  })

  it("实时筛选只查询最终输入，组字期间等待，清空时取消待发请求并保持焦点", async () => {
    serveSession()
    await openSession("/sessions/" + sessionId(1))
    const input = await screen.findByRole("searchbox")
    expect(screen.queryByRole("button", { name: "搜索" })).not.toBeInTheDocument()
    input.focus()
    const queries = () => requestsToPath("/events").map(url => url.searchParams.get("q")).filter(Boolean)
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: "jiao" } })
    fireEvent.keyDown(input, { key: "Enter", isComposing: true })
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(queries()).toEqual([])
    fireEvent.change(input, { target: { value: "饺" } })
    fireEvent.compositionEnd(input)
    fireEvent.change(input, { target: { value: "饺子" } })
    await waitFor(() => expect(queries()).toEqual(["饺子"]))
    expect(input).toHaveFocus()
    expect(screen.getByRole("searchbox")).toBe(input)
    fireEvent.change(input, { target: { value: "饺子皮" } })
    fireEvent.click(screen.getByRole("button", { name: "清除搜索" }))
    expect(input).toHaveValue("")
    expect(input).toHaveFocus()
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(queries()).toEqual(["饺子"])
    expect(requestsToPath("/events").at(-1)?.searchParams.has("q")).toBe(false)
  })

  it("单框搜索当前版本的字幕和 AI 内容，时间和文字可以分别清除", async () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(540)
    const id = sessionId(1)
    const start = sessions[0].live_start_ms
    const heat = [{ category: "chat", first_ms: start, count: 1 }]
    serveSession({ recordings: { heat, recognition_version: 1, subtitle_batches: 1, analysis_reports: 1 } })
    mock.server.use(
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.events, () => responses.ok(eventPageResponse([], null, 0))),
      http.get(API_PATH.detail + "/subtitles", ({ request }) => responses.ok({
        session_id: id, batch_count: 1,
        segments: new URL(request.url).searchParams.get("q") === "唱歌" ? [
          { start_ms: start, end_ms: start + 1000, text: "今天唱歌", source: "asr" },
        ] : [],
      })),
      http.get(API_PATH.detail + "/analyses", ({ request }) => responses.ok({
        session_id: id,
        reports: new URL(request.url).searchParams.get("q") === "吉他" ? [{
          window_start_ms: start, window_end_ms: start + 3000, generated_at_ms: start + 5000,
          model: "模型", provider: "test", summary: "乐器介绍", topics: ["吉他"], keywords: [],
          highlights: [], danmaku_context_included: true, chat_tokens_used: 100,
        }] : [],
      })),
    )
    await openSession("/sessions/" + id)
    fireEvent.click(await screen.findByRole("button", { name: "字幕" }))
    const input = () => screen.getByRole("searchbox")
    fireEvent.change(input(), { target: { value: "  唱歌  " } })
    expect(await screen.findByText("今天唱歌")).toBeInTheDocument()
    fireEvent.change(input(), { target: { value: "吉他" } })
    expect(await screen.findByText("话题 · 吉他")).toBeInTheDocument()
    expect(screen.queryByText("今天唱歌")).not.toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight", shiftKey: true })
    const chips = within(await screen.findByRole("group", { name: "当前筛选" }))
    expect(chips.getByRole("button", { name: "取消搜索" })).toBeInTheDocument()
    await waitFor(() => expect(requestsToPath("/analyses").at(-1)?.searchParams.has("from_ms")).toBe(true))
    fireEvent.click(chips.getByRole("button", { name: "取消时间筛选" }))
    expect(input()).toHaveValue("吉他")
    expect(await screen.findByText("话题 · 吉他")).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight", shiftKey: true })
    fireEvent.click(screen.getByRole("button", { name: "取消搜索" }))
    expect(screen.getByRole("button", { name: "取消时间筛选" })).toBeInTheDocument()
    expect(input()).toHaveValue("")
    expect(screen.getByRole("button", { name: "字幕" })).toHaveAttribute("aria-pressed", "false")
    await waitFor(() => {
      const params = requestsToPath("/events").at(-1)?.searchParams
      expect(params?.has("q")).toBe(false)
      expect(params?.has("from_ms")).toBe(true)
    })
  })

  it("从弹幕选择昵称时向服务器传昵称文本", async () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(540)
    const start = sessions[0].live_start_ms
    const events = wireDanmakuSeries(1, start / 1000)
    serveSession({
      events: eventPageResponse(events, null, 1),
      recordings: { heat: [{ category: "chat", first_ms: start, count: 1 }] },
    })
    await openSession("/sessions/" + sessionId(1))
    fireEvent.click(await screen.findByRole("button", { name: "只看 观众0 的记录" }))
    expect(screen.getByRole("searchbox")).toHaveValue("观众0")
    await waitFor(() => expect(requestsToPath("/events").at(-1)?.searchParams.get("author")).toBe("观众0"))
  })

  it.each([false, true])("点击发言者昵称立即筛选，点击正文不筛选（含字幕 %s）", async withSubtitles => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(540)
    const start = sessions[0].live_start_ms
    const id = sessionId(1)
    const events = wireDanmakuSeries(1, start / 1000)
    serveSession({
      events: eventPageResponse(events, null, 1),
      recordings: {
        heat: [{ category: "chat", first_ms: start, count: 1 }],
        ...(withSubtitles && { recognition_version: 1, subtitle_batches: 1 }),
      },
    })
    if (withSubtitles) {
      mock.server.use(
        http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
        http.get(API_PATH.detail + "/subtitles", () => responses.ok({
          session_id: id, batch_count: 1,
          segments: [{ start_ms: start, end_ms: start + 4000, text: "测试字幕", source: "asr" }],
        })),
      )
    }
    await openSession("/sessions/" + id)
    if (withSubtitles) await screen.findByText("测试字幕")
    const input = await screen.findByRole("searchbox")
    fireEvent.click(await screen.findByText("第 1 条"))
    expect(input).toHaveValue("")
    fireEvent.change(input, { target: { value: "尚未生效的搜索" } })
    fireEvent.click(screen.getByText("观众0"))
    expect(input).toHaveValue("观众0")
    await waitFor(() => {
      const params = requestsToPath("/events").at(-1)?.searchParams
      expect(params?.get("author")).toBe("观众0")
      expect(params?.has("q")).toBe(false)
    })
    expect(screen.queryByText("测试字幕")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "取消搜索" }))
    expect(input).toHaveValue("")
    if (withSubtitles) expect(await screen.findByText("测试字幕")).toBeInTheDocument()
  })

  it("按实际时间穿插字幕、弹幕和可跳转的 AI 总结", async () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(540)
    const id = sessionId(1)
    const start = sessions[0].live_start_ms
    const events = wireDanmakuSeries(3, start / 1000 + 1)
    serveSession({
      events: eventPageResponse(events, null, events.length),
      recordings: { recognition_version: 1, subtitle_batches: 1, analysis_reports: 1 },
    })
    mock.server.use(
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.detail + "/subtitles", () => responses.ok({
        session_id: id, batch_count: 1,
        segments: [{ start_ms: start + 1500, end_ms: start + 5000, text: "今天唱什么", source: "asr" }],
      })),
      http.get(API_PATH.detail + "/analyses", () => responses.ok({
        session_id: id,
        reports: [{
          window_start_ms: start + 2500, window_end_ms: start + 60000, generated_at_ms: start + 61000,
          model: "测试模型", provider: "test", summary: "正在征集点歌",
          highlights: [{ at_ms: start + 3000, title: "第一首歌", detail: "准备演唱" }],
          topics: ["点歌"], keywords: ["音乐"], danmaku_context_included: true, chat_tokens_used: 120,
        }],
      })),
    )
    await openSession("/sessions/" + id)
    fireEvent.click(await screen.findByRole("button", { name: "AI 总结" }))
    const feed = within(screen.getByRole("feed"))
    expect(await feed.findByText("正在征集点歌")).toBeInTheDocument()
    const items = feed.getAllByRole("article")
    expect(items).toHaveLength(5)
    const expected = ["第 1 条", "今天唱什么", "第 2 条", "正在征集点歌", "第 3 条"]
    expected.forEach((text, i) => expect(items[i]).toHaveTextContent(text))
    const summary = feed.getByRole("button", { name: /AI 总结/ })
    expect(summary).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(summary)
    expect(feed.getByText(/测试模型/)).toBeInTheDocument()
    fireEvent.click(feed.getByRole("button", { name: /第一首歌/ }))
    await waitFor(() => expect(requestsToPath("/events").some(url =>
      url.searchParams.get("at_ms") === String(start + 3000))).toBe(true))
  })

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
    const toolbarGroup = screen.getByRole("group", { name: "场次筛选与阅读操作" })
    expect(toolbarGroup.closest(".session-track")).toHaveClass("sticky")
    const toolbar = within(toolbarGroup)
    expect(toolbar.getByRole("searchbox")).toBeVisible()
    expect(toolbar.getByRole("button", { name: "字幕" })).toBeVisible()
    expect(toolbar.getByRole("button", { name: "紧凑行距" })).toBeVisible()
    expect(toolbar.getByRole("tablist", { name: "事件分类" })).toBeVisible()
    expect(screen.getByRole("navigation", { name: "主导航" })).toBeVisible()
    expect(screen.getByRole("combobox", { name: "搜索主播" })).toBeVisible()
    expect(screen.getByRole("link", { name: sessions[0].streamer_name })).toHaveAttribute(
      "href",
      expect.stringContaining(`/streamers/${sessions[0].streamer_uid}`),
    )
    fireEvent.click(toolbar.getByRole("button", { name: "收起演唱" }))
    expect(screen.queryByText("测试歌词")).not.toBeInTheDocument()
    expect(screen.getByText("演唱结束")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "AI 总结" }))
    fireEvent.click(screen.getByRole("button", { name: "字幕" }))
    expect(screen.queryByRole("button", { name: "AI 总结" })).not.toBeInTheDocument()
    expect(screen.getByRole("feed")).toBeInTheDocument()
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

  it("深链 ?at= 打开即定位：事件分页首屏就带 at_ms，并说明定位起点", async () => {
    const start = sessions[0].live_start_ms + 3_600_000
    serveSession()
    const { router } = await openSession(`/sessions/${sessionId(1)}?at=${start}`)

    expect(await screen.findByRole("heading", { level: 1, name: /周末歌回/ })).toBeInTheDocument()
    // location.search 是 URL 上的原样字符串；校验后的 at 由路由交给了页面
    expect(router.state.location.search).toEqual({ at: String(start) })
    await waitFor(() => expect(requestsToPath("/events").length).toBeGreaterThan(0))
    expect(requestsToPath("/events")[0].searchParams.get("at_ms")).toBe(String(start))
    // 18:47:06 开播一小时后
    expect(await screen.findByText("定位起点 19:47:06")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "从头查看" })).toBeInTheDocument()

    // 从头查看后不再带 at_ms；URL 上的 at 保留，刷新页面仍能回到这一刻
    fireEvent.click(screen.getByRole("button", { name: "从头查看" }))
    await waitFor(() => expect(requestsToPath("/events").at(-1)?.searchParams.has("at_ms")).toBe(false))
    expect(screen.queryByText(/定位起点/)).not.toBeInTheDocument()
    expect(router.state.location.search).toEqual({ at: String(start) })
  })

  it("深链的 ?at= 和分类可以同时存在，换分类后起点不再生效", async () => {
    const start = sessions[0].live_start_ms + 3_600_000
    serveSession()
    const { router } = await openSession(`/sessions/${sessionId(1)}?category=gift&at=${start}`)

    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({ category: "gift", at: String(start) })
    await waitFor(() => expect(requestsToPath("/events").some(url =>
      url.searchParams.get("at_ms") === String(start) && url.searchParams.get("category") === "gift")).toBe(true))

    const tablist = screen.getByRole("tablist", { name: "事件分类" })
    Object.defineProperty(tablist, "clientWidth", { value: 400, configurable: true })
    fireEvent.click(within(tablist).getByRole("tab", { name: "全部 341" }))
    await waitFor(() => expect(router.state.location.search).toEqual({ at: String(start) }))
    await waitFor(() => expect(requestsToPath("/events").at(-1)?.searchParams.has("category")).toBe(false))
    expect(requestsToPath("/events").at(-1)?.searchParams.has("at_ms")).toBe(false)
    expect(screen.queryByText(/定位起点/)).not.toBeInTheDocument()
  })

  it.each(["-5", "12.5", "abc", "1e5"])("非法的 ?at=%s 被丢弃，按从头阅读打开", async (at) => {
    serveSession()
    const { router } = await openSession(`/sessions/${sessionId(1)}?at=${at}`)

    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument()
    expect(router.state.location.search).toEqual({})
    await waitFor(() => expect(requestsToPath("/events").length).toBeGreaterThan(0))
    expect(requestsToPath("/events").every((url) => !url.searchParams.has("at_ms"))).toBe(true)
    expect(screen.queryByText(/定位起点/)).not.toBeInTheDocument()
  })

  it("演唱片段列表显示识别出的歌名与歌手，待确认带标记，点击仍然定位", async () => {
    const start = sessions[0].live_start_ms + 60_000
    serveSession({ recordings: {
      songs: [
        // 人工确认过的歌不再被录制端的旧标记拖回「待确认」
        { start_ms: start, end_ms: start + 90_000, singing_ms: 80_000, needs_review: true,
          performance_type: "live_cover", identification: IDENTIFICATIONS.confirmed },
        { start_ms: start + 200_000, end_ms: start + 290_000, singing_ms: 80_000, needs_review: false,
          performance_type: "sing_along", identification: IDENTIFICATIONS.review },
        { start_ms: start + 400_000, end_ms: start + 490_000, singing_ms: 80_000, needs_review: false,
          title_guess: "猜的歌名", identification: IDENTIFICATIONS.none },
      ],
    } })
    await openSession(`/sessions/${sessionId(1)}`)
    fireEvent.click(await screen.findByText("演唱片段 · 3 段"))

    const list = screen.getByRole("list", { name: "演唱时间轴" })
    const rows = within(list).getAllByRole("button")
    expect(rows[0]).toHaveTextContent("夜曲 · 周杰伦")
    expect(rows[0]).toHaveTextContent("翻唱")
    expect(rows[1]).toHaveTextContent("晴天 · 周杰伦")
    expect(rows[1]).toHaveTextContent("跟唱")
    expect(rows[1]).toHaveTextContent("待确认")
    // 第一首人工确认过：虽然录制端标了 needs_review，也不再显示待确认
    expect(rows[0]).not.toHaveTextContent("待确认")
    expect(rows[2]).toHaveTextContent("猜的歌名")
    expect(rows[2]).not.toHaveTextContent("演唱片段")
    // 只有第二首带标记
    expect(within(list).getAllByText("待确认")).toHaveLength(1)
    expect(rows[1].title).toBe("晴天 · 周杰伦 · 跟唱 · 待确认，定位到开唱时的弹幕")

    fireEvent.click(rows[1])
    await waitFor(() => expect(requestsToPath("/events").some(url =>
      url.searchParams.get("at_ms") === String(start + 200_000))).toBe(true))
  })

  it("同步阅读时间线的歌名用识别结果，待确认带图标与底色", async () => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(540)
    const start = sessions[0].live_start_ms
    serveSession({ recordings: {
      recognition_version: 1, subtitle_batches: 1,
      songs: [{
        start_ms: start, end_ms: start + 90_000, singing_ms: 80_000, needs_review: false,
        performance_type: "sing_along", identification: IDENTIFICATIONS.review,
      }],
    } })
    mock.server.use(
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.detail + "/subtitles", () => responses.ok({
        session_id: sessionId(1), batch_count: 1, segments: [],
      })),
    )
    await openSession(`/sessions/${sessionId(1)}`)

    const header = await screen.findByRole("button", { name: /晴天 · 周杰伦 · 跟唱 · 待确认 · 18:47:06/ })
    expect(header).toHaveAttribute("title", expect.stringContaining("晴天 · 周杰伦"))
    const badge = within(header).getByText("待确认")
    expect(badge).toHaveClass("bg-fill")
    expect(badge.querySelector("svg")).not.toBeNull()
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
    expect(mock.requests.filter((url) => url.pathname !== "/api/v1/ping" && url.pathname !== "/api/v1/announcements")).toHaveLength(0)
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
  it.each([false, true])("页面滚动到列表末尾时追加下一页（同步阅读 %s）", async linked => {
    const start = sessions[0].live_start_ms
    const first = wireDanmakuSeries(3, start / 1000)
    // 第二页的 id 必须和第一页不同：数据层会按 id 去掉跨页重叠
    const second = wireDanmakuSeries(2, start / 1000 + 10).map((event, index) => ({
      ...event,
      content: `第 ${index + 4} 条`,
      id: `dm-page2-${index}`,
    }))
    let page = 0
    mock.reset(
      http.get(API_PATH.detail, () => responses.ok({
        ...sessionDetail(sessions[0]), recognition_version: 1, subtitle_batches: linked ? 1 : 0,
      })),
      http.get(API_PATH.adminMe, () => responses.ok({ authenticated: false })),
      http.get(API_PATH.detail + "/subtitles", () => responses.ok({
        session_id: sessions[0].session_id, batch_count: 1, segments: [],
      })),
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
    const sentinel = await waitFor(() => {
      const observer = fakeObservers.filter(item => item.rootMargin.includes("800px")).at(-1)
      expect(observer).toBeDefined()
      return observer
    })
    await act(async () => sentinel?.trigger(true))

    expect(await screen.findByText("第 4 条")).toBeInTheDocument()
    expect(await screen.findByText("第 5 条")).toBeInTheDocument()
    expect(requestsToPath("/events")).toHaveLength(2)
    expect(requestsToPath("/events")[1].searchParams.get("after")).toBe(
      `${first.at(-1)!.timestamp * 1000}:${first.at(-1)!.id}`,
    )
    if (linked) expect(screen.queryByRole("button", { name: "加载后续记录" })).not.toBeInTheDocument()
    else expect(await screen.findByText("已经到最后了")).toBeInTheDocument()
  })
})
