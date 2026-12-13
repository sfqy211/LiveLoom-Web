import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cutoffEvent, entryEvent, giftEvent, guardEvent, liveEvent, makeEvent, preparingEvent, superChatEvent } from "@/test/fixtures/events"
import { clearArchiveImageCache } from "@/components/danmaku/image-cache"
import { EventTimeline } from "./EventTimeline"

/**
 * 可控的 IntersectionObserver 替身。setup.ts 里的那个什么都不做，这里需要由测试决定
 * 「哨兵什么时候算进入视口」。测试结束后恢复原状，不影响别的测试文件。
 */
type Entry = { isIntersecting: boolean }

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = []

  readonly observe = vi.fn()
  readonly unobserve = vi.fn()
  readonly disconnect = vi.fn()

  constructor(
    private readonly callback: (entries: Entry[]) => void,
    readonly options: IntersectionObserverInit | undefined,
  ) {
    FakeIntersectionObserver.instances.push(this)
  }

  /** 模拟浏览器报告一次相交状态。 */
  report(isIntersecting: boolean) {
    this.callback([{ isIntersecting }])
  }
}

const RealIntersectionObserver = window.IntersectionObserver
const SENTINEL_ROOT_MARGIN = "0px 0px 800px 0px"

/**
 * 只取时间线哨兵的那一个观察器。玻璃组件库也会创建 IntersectionObserver（用于降级画质），
 * 它们排在后面，不按 rootMargin 过滤就会把测试事件喂给库的回调。
 */
function latestObserver(): FakeIntersectionObserver {
  const observer = FakeIntersectionObserver.instances.filter(
    (instance) => instance.options?.rootMargin === SENTINEL_ROOT_MARGIN,
  ).at(-1)
  if (!observer) throw new Error("组件没有创建哨兵的 IntersectionObserver")
  return observer
}

function sentinelObservers(): FakeIntersectionObserver[] {
  return FakeIntersectionObserver.instances.filter(
    (instance) => instance.options?.rootMargin === SENTINEL_ROOT_MARGIN,
  )
}

beforeEach(() => {
  clearArchiveImageCache()
  // 图片走内存缓存（fetch → blob → object URL），jsdom 里给一个可控替身
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob([new Uint8Array([1])]), { status: 200 })))
  let counter = 0
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: vi.fn(() => `blob:event-timeline/${++counter}`),
    revokeObjectURL: vi.fn(),
  }))
  FakeIntersectionObserver.instances = []
  window.IntersectionObserver = FakeIntersectionObserver as unknown as typeof IntersectionObserver
  // jsdom 没有布局，所有元素量出来都是 0 高，虚拟器据此会把前面的行判为「不在视口里」。
  // 给一个固定行高，虚拟器就能像在真实页面里一样按顺序渲染。
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(32)
  // 虚拟器挂载时会把窗口滚到当前位置，jsdom 没有实现 scrollTo。
  vi.stubGlobal("scrollTo", vi.fn())
})

afterEach(() => {
  clearArchiveImageCache()
  window.IntersectionObserver = RealIntersectionObserver
  vi.unstubAllGlobals()
})

const threeEvents = () => [
  makeEvent({ id: "a", content: "第一条", timestamp: 1797165439 }),
  makeEvent({ id: "b", content: "第二条", timestamp: 1797165440 }),
  makeEvent({ id: "c", content: "第三条", timestamp: 1797165441 }),
]

describe("EventTimeline 的结构", () => {
  it("渲染 feed、日期分隔和带序号的事件行", () => {
    render(<EventTimeline events={threeEvents()} ariaLabel="弹幕记录" />)

    expect(screen.getByRole("feed", { name: "弹幕记录" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 3, name: "2026-12-13 周日" })).toBeInTheDocument()

    const articles = screen.getAllByRole("article")
    expect(articles).toHaveLength(3)
    expect(articles.map((article) => article.getAttribute("aria-posinset"))).toEqual(["1", "2", "3"])
    expect(articles.map((article) => article.getAttribute("aria-setsize"))).toEqual(["3", "3", "3"])
    expect(screen.getByText("第一条")).toBeInTheDocument()
    expect(screen.getByText("第三条")).toBeInTheDocument()
  })

  it("还有下一页没加载时，事件总数按约定写成 -1", () => {
    render(<EventTimeline events={threeEvents()} hasNextPage />)
    expect(screen.getAllByRole("article")[0]).toHaveAttribute("aria-setsize", "-1")
  })

  it("每一行都登记了索引，虚拟器靠它把量出来的高度记到对应的行上", () => {
    const { container } = render(<EventTimeline events={threeEvents()} />)
    const indexes = [...container.querySelectorAll("[data-index]")].map((node) => node.getAttribute("data-index"))
    expect(indexes).toEqual(["0", "1", "2", "3"])
  })

  it("没有事件时什么都不渲染，空态交给页面", () => {
    const { container } = render(<EventTimeline events={[]} hasNextPage onEndReached={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
    expect(sentinelObservers()).toHaveLength(0)
  })

  it("按天分组：日期行是分组里的第一个孩子", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ id: "a", timestamp: Date.UTC(2026, 11, 13, 15, 59, 59) / 1000 }),
          makeEvent({ id: "b", timestamp: Date.UTC(2026, 11, 13, 16, 0, 0) / 1000 }),
        ]}
      />,
    )
    const firstDay = screen.getByRole("heading", { level: 3, name: "2026-12-13 周日" }).closest('[role="group"]')
    const secondDay = screen.getByRole("heading", { level: 3, name: "2026-12-14 周一" }).closest('[role="group"]')
    expect(firstDay).not.toBeNull()
    expect(secondDay).not.toBeNull()
    expect(firstDay).not.toBe(secondDay)
    expect(firstDay?.querySelectorAll('[role="article"]')).toHaveLength(1)
    expect(secondDay?.querySelectorAll('[role="article"]')).toHaveLength(1)
  })
})

describe("EventTimeline 的触底加载", () => {
  it("哨兵提前 800px 开始观察", () => {
    render(<EventTimeline events={threeEvents()} hasNextPage />)
    expect(latestObserver().options?.rootMargin).toBe("0px 0px 800px 0px")
  })

  it("哨兵进入视口时请求下一页，同一批事件只请求一次", () => {
    const onEndReached = vi.fn()
    render(<EventTimeline events={threeEvents()} hasNextPage onEndReached={onEndReached} />)

    latestObserver().report(true)
    expect(onEndReached).toHaveBeenCalledTimes(1)

    latestObserver().report(true)
    latestObserver().report(false)
    latestObserver().report(true)
    expect(onEndReached).toHaveBeenCalledTimes(1)
  })

  it("没有下一页时不请求", () => {
    const onEndReached = vi.fn()
    render(<EventTimeline events={threeEvents()} hasNextPage={false} onEndReached={onEndReached} />)
    latestObserver().report(true)
    expect(onEndReached).not.toHaveBeenCalled()
  })

  it("没有传 onEndReached 时哨兵进入视口也不会出错", () => {
    render(<EventTimeline events={threeEvents()} hasNextPage />)
    expect(() => latestObserver().report(true)).not.toThrow()
  })

  it("正在加载时不重复请求；新的一页接上来后哨兵还在视口里就继续请求", () => {
    const onEndReached = vi.fn()
    const firstPage = threeEvents()
    const { rerender } = render(
      <EventTimeline events={firstPage} hasNextPage isFetchingNextPage onEndReached={onEndReached} />,
    )

    latestObserver().report(true)
    expect(onEndReached).not.toHaveBeenCalled()

    const secondPage = [...firstPage, makeEvent({ id: "d", content: "第四条", timestamp: 1797165442 })]
    rerender(<EventTimeline events={secondPage} hasNextPage isFetchingNextPage={false} onEndReached={onEndReached} />)
    expect(onEndReached).toHaveBeenCalledTimes(1)
    expect(screen.getByText("第四条")).toBeInTheDocument()

    // 数据没变时不会因为重新渲染再请求一次。
    rerender(<EventTimeline events={secondPage} hasNextPage isFetchingNextPage={false} onEndReached={onEndReached} />)
    expect(onEndReached).toHaveBeenCalledTimes(1)
  })

  it("哨兵不在视口里时，即使加载完成也不请求", () => {
    const onEndReached = vi.fn()
    const firstPage = threeEvents()
    const { rerender } = render(
      <EventTimeline events={firstPage} hasNextPage isFetchingNextPage onEndReached={onEndReached} />,
    )
    latestObserver().report(false)

    rerender(<EventTimeline events={[...firstPage, makeEvent({ id: "d" })]} hasNextPage onEndReached={onEndReached} />)
    expect(onEndReached).not.toHaveBeenCalled()
  })

  it("加载失败后不自动重试，由用户点「重试」", () => {
    const onEndReached = vi.fn()
    const onRetry = vi.fn()
    const firstPage = threeEvents()
    const { rerender } = render(
      <EventTimeline events={firstPage} hasNextPage onEndReached={onEndReached} />,
    )
    latestObserver().report(true)
    expect(onEndReached).toHaveBeenCalledTimes(1)

    const loadMoreError = { message: "网络连接中断", onRetry }
    rerender(
      <EventTimeline events={firstPage} hasNextPage loadMoreError={loadMoreError} onEndReached={onEndReached} />,
    )
    latestObserver().report(true)
    expect(onEndReached).toHaveBeenCalledTimes(1)

    expect(screen.getByRole("alert")).toHaveTextContent("后面的记录没能加载（网络连接中断）。")
    fireEvent.click(screen.getByRole("button", { name: "重试" }))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("错误提示消失后最多补一次请求，不会反复触发", () => {
    const onEndReached = vi.fn()
    const page = threeEvents()
    const error = { message: "出错了", onRetry: vi.fn() }
    const { rerender } = render(
      <EventTimeline events={page} hasNextPage loadMoreError={error} onEndReached={onEndReached} />,
    )
    latestObserver().report(true)
    expect(onEndReached).not.toHaveBeenCalled()

    // 父组件重渲染、错误原样传回来：不算状态变化。
    rerender(<EventTimeline events={page} hasNextPage loadMoreError={{ ...error }} onEndReached={onEndReached} />)
    expect(onEndReached).not.toHaveBeenCalled()

    // 页面把错误清掉了（例如重新取数后状态复位）：哨兵还在视口里，补一次请求。
    rerender(<EventTimeline events={page} hasNextPage onEndReached={onEndReached} />)
    expect(onEndReached).toHaveBeenCalledTimes(1)

    rerender(<EventTimeline events={page} hasNextPage onEndReached={onEndReached} />)
    rerender(<EventTimeline events={page} hasNextPage isFetchingNextPage onEndReached={onEndReached} />)
    rerender(<EventTimeline events={page} hasNextPage onEndReached={onEndReached} />)
    expect(onEndReached).toHaveBeenCalledTimes(1)
  })
})

describe("EventTimeline 的状态提示", () => {
  it("加载下一页时标记 aria-busy，并给出文字提示", async () => {
    const { rerender } = render(<EventTimeline events={threeEvents()} hasNextPage />)
    expect(screen.getByRole("feed")).not.toHaveAttribute("aria-busy")

    rerender(<EventTimeline events={threeEvents()} hasNextPage isFetchingNextPage />)
    expect(screen.getByRole("feed")).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("status")).toHaveTextContent("正在加载更多记录")
    expect(screen.getByText("正在加载更多")).toBeInTheDocument()

    rerender(<EventTimeline events={threeEvents()} hasNextPage />)
    await waitFor(() => expect(screen.getByRole("feed")).not.toHaveAttribute("aria-busy"))
    expect(screen.getByRole("status")).toBeEmptyDOMElement()
  })

  it("到底后给一句收尾提示；还有下一页时留白", () => {
    const { rerender } = render(<EventTimeline events={threeEvents()} hasNextPage={false} />)
    expect(screen.getByText("已经到最后了")).toBeInTheDocument()

    rerender(<EventTimeline events={threeEvents()} hasNextPage />)
    expect(screen.queryByText("已经到最后了")).toBeNull()
  })
})

describe("EventTimeline 里的事件类型", () => {
  it("开播 / 下播 / 被切断画成居中的标记，时间用北京时间", () => {
    render(<EventTimeline events={[liveEvent, makeEvent({ id: "m" }), preparingEvent, cutoffEvent]} />)

    expect(screen.getByText("开播")).toBeInTheDocument()
    expect(screen.getByText("下播")).toBeInTheDocument()
    expect(screen.getByText("直播被切断")).toBeInTheDocument()
    // 归档里的时间固定按北京时间，由 kit 的格式化函数保证，和运行环境的时区无关。
    expect(screen.getByText("12:45:36", { selector: "time" })).toBeInTheDocument()
    expect(screen.getByText("20:40:00", { selector: "time" })).toBeInTheDocument()
    expect(screen.getByText("20:40:30", { selector: "time" })).toBeInTheDocument()

    // 被切断的原因跟在文案后面；标记不是消息，没有右键菜单入口。
    expect(screen.getByText("直播涉及违规内容，已被切断")).toBeInTheDocument()
    const markers = screen.getAllByText("开播").map((node) => node.closest('[role="article"]'))
    for (const marker of markers) {
      expect(marker).not.toHaveTextContent("开播了")
      expect(marker?.querySelector('[role="button"]')).toBeNull()
    }
  })

  it("弹幕、进场、礼物、舰长、醒目留言按消息渲染，并且都能打开操作菜单", () => {
    render(<EventTimeline events={[makeEvent({ id: "d" }), entryEvent, giftEvent, guardEvent, superChatEvent]} />)

    expect(screen.getByRole("button", { name: /跑起来/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /进入了直播间/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /小花花/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /舰长/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /早日上魔王S/ })).toBeInTheDocument()
    expect(screen.getByText("¥1", { selector: ".danmaku-price-chip" })).toBeInTheDocument()
    expect(screen.getByText("¥198", { selector: ".danmaku-price-chip" })).toBeInTheDocument()
    expect(screen.getByText("¥50", { selector: ".danmaku-price-chip" })).toBeInTheDocument()
  })

  it("图片经过归档的地址策略", async () => {
    render(<EventTimeline events={[makeEvent({ id: "d", wealthLevel: 12 })]} />)
    // 图片经内存缓存异步取到，最终 src 是 blob；原始地址由请求参数体现
    await screen.findByRole("img", { name: "荣耀等级 12" })
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.endsWith("/wealth-level/12.webp"))).toBe(true)
  })

  it("重复的事件 id 只渲染一次", () => {
    const event = makeEvent({ id: "dup", content: "只应出现一次" })
    render(<EventTimeline events={[event, event]} />)
    expect(screen.getAllByText("只应出现一次")).toHaveLength(1)
    expect(screen.getAllByRole("article")).toHaveLength(1)
  })

  it("className 落在最外层", () => {
    const { container } = render(<EventTimeline events={threeEvents()} className="my-timeline" />)
    expect(container.firstElementChild).toHaveClass("my-timeline")
  })
})
