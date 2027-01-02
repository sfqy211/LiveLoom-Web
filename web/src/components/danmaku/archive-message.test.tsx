import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ArchiveMessage, openExternalUrl, resolveArchiveImageUrl } from "."
import { clearArchiveImageCache } from "./image-cache"
import { bigEmotEvent, giftEvent, makeEvent, smallEmotEvent, superChatEvent } from "@/test/fixtures/events"

/** 图片现在先走内存缓存（fetch → blob → object URL）。jsdom 里给一个可控的替身：
 *  fetch 返回一张 1×1 的假 PNG，URL.createObjectURL 打上可辨认的前缀，断言只看前缀和属性。 */
function stubImageFetch() {
  const fetchMock = vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }), { status: 200 }))
  vi.stubGlobal("fetch", fetchMock)
  let counter = 0
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: vi.fn(() => `blob:archive-image/${++counter}`),
    revokeObjectURL: vi.fn(),
  }))
  return fetchMock
}

beforeEach(() => {
  clearArchiveImageCache()
  stubImageFetch()
})

afterEach(() => {
  clearArchiveImageCache()
  vi.unstubAllGlobals()
})

describe("resolveArchiveImageUrl", () => {
  it("把财富等级的虚拟地址映射到本站自带的图标", () => {
    expect(resolveArchiveImageUrl("wealth-level://12")).toBe("/wealth-level/12.webp")
    expect(resolveArchiveImageUrl("wealth-level://1")).toBe("/wealth-level/1.webp")
    expect(resolveArchiveImageUrl("wealth-level://80")).toBe("/wealth-level/80.webp")
  })

  it("越界或不是整数的等级不产出地址，免得打出 404", () => {
    for (const bad of ["wealth-level://0", "wealth-level://81", "wealth-level://999", "wealth-level://abc", "wealth-level://12.5", "wealth-level://-3", "wealth-level://", "wealth-level://12x"]) {
      expect(resolveArchiveImageUrl(bad), bad).toBe("")
    }
  })

  it("普通地址原样放行，http 与协议相对地址升到 https", () => {
    expect(resolveArchiveImageUrl("https://i0.hdslb.com/a.png")).toBe("https://i0.hdslb.com/a.png")
    expect(resolveArchiveImageUrl("http://i0.hdslb.com/a.png")).toBe("https://i0.hdslb.com/a.png")
    expect(resolveArchiveImageUrl("//i0.hdslb.com/a.png")).toBe("https://i0.hdslb.com/a.png")
  })
})

describe("ArchiveMessage 的图片", () => {
  it("财富等级图标带 no-referrer，并指向本站资源", async () => {
    render(<ArchiveMessage event={makeEvent({ wealthLevel: 12 })} />)
    // 地址是异步从缓存取到的，等 <img> 出现
    const icon = await screen.findByRole("img", { name: "荣耀等级 12" })
    expect(icon).toHaveAttribute("src", expect.stringMatching(/^blob:archive-image\//))
    expect(icon).toHaveAttribute("referrerpolicy", "no-referrer")
    expect(icon).toHaveAttribute("loading", "lazy")
    expect(icon).toHaveAttribute("decoding", "async")
  })

  it("等级为 0 或越界时不渲染图片", () => {
    const { unmount } = render(<ArchiveMessage event={makeEvent({ wealthLevel: 0 })} />)
    expect(screen.queryByRole("img")).toBeNull()
    unmount()
    render(<ArchiveMessage event={makeEvent({ wealthLevel: 99 })} />)
    expect(screen.queryByRole("img")).toBeNull()
  })

  it("小表情同样不带 referrer，并且走 https", async () => {
    render(<ArchiveMessage event={smallEmotEvent} />)
    const emot = await screen.findByRole("img", { name: "[赞]" })
    expect(emot).toHaveAttribute("referrerpolicy", "no-referrer")
    // 实际地址经缓存取到后变成 blob，原始 https 地址由 fetch 参数体现
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toMatch(/^https:\/\//)
  })

  it("大表情整条消息是一张图", async () => {
    render(<ArchiveMessage event={bigEmotEvent} />)
    const emot = await screen.findByRole("img", { name: "room_1883358196_84748" })
    expect(emot).toHaveAttribute("referrerpolicy", "no-referrer")
    // 这条事件里还有财富等级图标，取「表情那一张」的请求地址来断言
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]))
    expect(urls.some((url) => url.startsWith("https://"))).toBe(true)
  })

  it("行内表情和大表情统一缩放到 1.25em，荣耀等级图标不受影响", async () => {
    const { unmount } = render(<ArchiveMessage event={smallEmotEvent} />)
    const small = await screen.findByRole("img", { name: "[赞]" })
    expect(small.style.height).toBe("1.25em")
    expect(small.style.width).toBe("auto")
    unmount()

    render(
      <ArchiveMessage
        event={makeEvent({
          content: "多喝热水[贴纸]",
          emots: {
            "[贴纸]": {
              count: 1,
              descript: "[贴纸]",
              emoji: "[贴纸]",
              url: "https://i0.hdslb.com/bfs/live/sticker.png",
              width: 162,
              height: 162,
            },
          },
        })}
      />,
    )
    const oversized = await screen.findByRole("img", { name: "[贴纸]" })
    expect(oversized.style.height).toBe("1.25em")
    expect(oversized.style.width).toBe("auto")
    unmount()

    render(<ArchiveMessage event={bigEmotEvent} />)
    const big = await screen.findByRole("img", { name: "room_1883358196_84748" })
    expect(big.style.height).toBe("1.25em")
    expect(big.style.width).toBe("auto")
    const wealth = await screen.findByRole("img", { name: "荣耀等级 14" })
    expect(wealth.style.height).not.toBe("1.25em")
    expect(wealth.style.height).toMatch(/^\d+px$/)
  })
})

describe("图片缓存", () => {
  it("同一张图卸载再挂载不会重复请求", async () => {
    const { unmount } = render(<ArchiveMessage event={makeEvent({ wealthLevel: 12 })} />)
    await screen.findByRole("img", { name: "荣耀等级 12" })
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)

    unmount()
    render(<ArchiveMessage event={makeEvent({ wealthLevel: 12 })} />)
    // 第二次挂载命中内存缓存，同步拿到地址，不再发请求
    expect(await screen.findByRole("img", { name: "荣耀等级 12" })).toBeInTheDocument()
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
})

describe("ArchiveMessage 的外链", () => {
  it("默认在新标签页打开用户主页，不带 opener 和 referrer", () => {
    const open = vi.fn()
    vi.stubGlobal("open", open)
    render(<ArchiveMessage event={makeEvent()} />)

    fireEvent.contextMenu(screen.getByRole("button", { name: /跑起来/ }))
    fireEvent.click(screen.getByRole("menuitem", { name: "打开主页" }))

    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith("https://space.bilibili.com/379253401", "_blank", "noopener,noreferrer")
  })

  it("调用方接管时把地址交给它", () => {
    const onOpenUrl = vi.fn()
    render(<ArchiveMessage event={makeEvent()} onOpenUrl={onOpenUrl} />)

    fireEvent.contextMenu(screen.getByRole("button", { name: /跑起来/ }))
    fireEvent.click(screen.getByRole("menuitem", { name: "打开主页" }))

    expect(onOpenUrl).toHaveBeenCalledWith("https://space.bilibili.com/379253401")
  })

  it("没有 uid 的事件不提供主页入口", () => {
    render(<ArchiveMessage event={makeEvent({ uid: 0 })} />)
    fireEvent.contextMenu(screen.getByRole("button", { name: /跑起来/ }))
    expect(screen.queryByRole("menuitem", { name: "打开主页" })).toBeNull()
  })
})

describe("openExternalUrl", () => {
  it.each([
    "javascript:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "http://space.bilibili.com/1",
    "file:///etc/passwd",
    "//space.bilibili.com/1",
    "/sessions/abc",
    "",
  ])("不放行 %j", (url) => {
    const open = vi.fn()
    const handler = vi.fn()
    vi.stubGlobal("open", open)
    openExternalUrl(url, handler)
    openExternalUrl(url)
    expect(open).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
  })

  it("放行 https", () => {
    const handler = vi.fn()
    openExternalUrl("https://space.bilibili.com/1", handler)
    expect(handler).toHaveBeenCalledWith("https://space.bilibili.com/1")
  })
})

describe("ArchiveMessage 的外观", () => {
  it("不写死主题，跟随 <html> 上的 .dark", () => {
    const { container } = render(<ArchiveMessage event={makeEvent()} />)
    expect(container.querySelector(".danmaku-message")).not.toHaveAttribute("data-theme")
  })

  it("归档里不画气泡，保证正文读得清", () => {
    const { container } = render(<ArchiveMessage event={makeEvent({ bubbleColor: "#1453BAFF,#3353BAFF,#3353BAFF" })} />)
    expect(container.querySelector(".danmaku-message-bubble")).toBeNull()
    expect(screen.getByText("跑起来")).toBeInTheDocument()
  })

  it("礼物、醒目留言保留金额胶囊与名称", () => {
    const { unmount } = render(<ArchiveMessage event={giftEvent} />)
    expect(screen.getByText("¥1", { selector: ".danmaku-price-chip" })).toBeInTheDocument()
    expect(screen.getByText("小花花")).toBeInTheDocument()
    expect(screen.getByText("×10")).toBeInTheDocument()
    unmount()

    render(<ArchiveMessage event={superChatEvent} />)
    expect(screen.getByText("¥50", { selector: ".danmaku-price-chip" })).toBeInTheDocument()
    expect(screen.getByText(superChatEvent.content)).toBeInTheDocument()
  })

  it("允许选中正文，并合并调用方传入的 className", () => {
    const { container } = render(<ArchiveMessage event={makeEvent()} className="extra-class" />)
    const frame = container.firstElementChild
    expect(frame).toHaveClass("extra-class")
    expect(frame?.className).toContain("[&_.danmaku-message]:select-text")
  })
})
