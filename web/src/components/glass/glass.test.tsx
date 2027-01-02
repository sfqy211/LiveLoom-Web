import { QueryClientProvider } from "@tanstack/react-query"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { newQueryClient } from "@/test/fixtures/query-client"
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BackButton } from "./back-button"
import { DatePicker } from "./date-picker"
import { SearchField } from "./search-field"
import { ChromeSelect } from "./select"
import { SegmentedControl } from "./segmented-control"
import { StateView } from "./state-view"
import { StatusBadge } from "./status-badge"
import { ChromeLink } from "./glass-link"
import { TopBar } from "./top-bar"
import { ThemeToggle } from "./theme-toggle"

/** 顶栏和返回按钮要用路由，这里给它们配一个内存历史的路由器。 */
async function renderInRouter(ui: ReactNode, entries: string[]) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <>{ui}</> }),
    history: createMemoryHistory({ initialEntries: entries }),
  })
  // 路由是异步加载的，先加载完再渲染，断言时组件才在文档里
  await router.load()
  const view = render(<RouterProvider router={router} />)
  return { ...view, router }
}

/** 让输入框真的受控，才能像页面上一样边输入边回写。 */
function SearchHarness({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState("")
  return (
    <SearchField
      value={value}
      onChange={(next) => {
        setValue(next)
        onChange(next)
      }}
      aria-label="搜索主播"
    />
  )
}

/**
 * 组件库按轨道宽度算每个分段的位置。jsdom 没有布局，宽度是 0，
 * 任何点击都会落到第 0 段，所以要给它一个宽度。
 */
function giveTrackWidth(element: HTMLElement, width: number) {
  Object.defineProperty(element, "clientWidth", {
    value: width,
    configurable: true,
  })
}

afterEach(() => {
  document.documentElement.classList.remove("dark")
  document.documentElement.removeAttribute("data-theme")
  localStorage.clear()
})

describe("SearchField", () => {
  it("每击一次键就把值交给调用方，清除按钮有中文名称", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<SearchHarness onChange={onChange} />)

    const input = screen.getByRole("searchbox", { name: "搜索主播" })
    await user.type(input, "星")

    expect(onChange).toHaveBeenLastCalledWith("星")

    // 名称必须是中文，而不是组件库默认的 "Clear"
    await user.click(screen.getByRole("button", { name: "清除搜索" }))
    expect(onChange).toHaveBeenLastCalledWith("")
    expect(input).toHaveValue("")
  })

  it("按回车时带着当前值触发提交", async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(
      <SearchField
        value="测试"
        onChange={() => {}}
        onSubmit={onSubmit}
        aria-label="搜索主播"
      />,
    )

    const input = screen.getByRole("searchbox", { name: "搜索主播" })
    await user.click(input)
    await user.keyboard("{Enter}")
    expect(onSubmit).toHaveBeenCalledWith("测试")
  })
})

describe("SegmentedControl", () => {
  const options = [
    { value: "all", label: "全部" },
    { value: "chat", label: "弹幕" },
    { value: "gift", label: "礼物" },
  ] as const

  it("是一个带名称的 tablist，点击后按值回调", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <SegmentedControl
        options={options}
        value="all"
        onChange={onChange}
        aria-label="事件分类"
      />,
    )

    const list = screen.getByRole("tablist", { name: "事件分类" })
    expect(within(list).getAllByRole("tab")).toHaveLength(3)
    expect(within(list).getByRole("tab", { name: "弹幕" })).toHaveAttribute(
      "aria-selected",
      "false",
    )
    expect(within(list).getByRole("tab", { name: "全部" })).toHaveAttribute(
      "aria-selected",
      "true",
    )

    giveTrackWidth(list, 300)
    await user.click(within(list).getByRole("tab", { name: "礼物" }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith("gift")
  })

  it("键盘左右方向键也能切换", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <SegmentedControl
        options={options}
        value="all"
        onChange={onChange}
        aria-label="事件分类"
      />,
    )

    within(screen.getByRole("tablist", { name: "事件分类" }))
      .getByRole("tab", { name: "全部" })
      .focus()
    await user.keyboard("{ArrowRight}")
    expect(onChange).toHaveBeenCalledExactlyOnceWith("chat")
  })

  it("值不在选项里时选中第一项，不会报错", () => {
    render(
      <SegmentedControl
        options={options}
        value={"nope" as "all"}
        onChange={() => {}}
        aria-label="事件分类"
      />,
    )

    const list = screen.getByRole("tablist", { name: "事件分类" })
    expect(within(list).getByRole("tab", { name: "全部" })).toHaveAttribute(
      "aria-selected",
      "true",
    )
  })
})

describe("DatePicker", () => {
  it("没有选中日期时按钮叫「按日期筛选」，选「今天」后回调北京时间的当天", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DatePicker onChange={onChange} />)

    await user.click(screen.getByRole("button", { name: "按日期筛选" }))
    const dialog = screen.getByRole("dialog")
    expect(dialog).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "今天" }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(formatArchiveDay(Date.now()))
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })

  it("已有日期时按钮带上日期标签，「清除」回调 undefined", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<DatePicker value="2026-12-01" onChange={onChange} />)

    const trigger = screen.getByRole("button", { name: /按日期筛选/ })
    // 今年的日期省略年份
    expect(trigger).toHaveTextContent("12月1日 周二")

    await user.click(trigger)
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "清除" }),
    )
    expect(onChange).toHaveBeenCalledExactlyOnceWith(undefined)
  })

  it("非法日期不当作已选中", () => {
    render(<DatePicker value="2026-02-31" onChange={() => {}} />)

    expect(screen.getByRole("button", { name: "按日期筛选" })).toHaveTextContent(
      "日期",
    )
  })
})

describe("ChromeLink", () => {
  it("真链接；普通点击交给路由做站内跳转", async () => {
    const user = userEvent.setup()
    const { router } = await renderInRouter(
      <ChromeLink href="/sessions/abc">某一场</ChromeLink>,
      ["/"],
    )

    const link = screen.getByRole("link", { name: "某一场" })
    expect(link).toHaveAttribute("href", "/sessions/abc")

    await user.click(link)
    expect(router.history.location.href).toBe("/sessions/abc")
  })

  it("按住 Ctrl 点击保留浏览器默认行为（新标签页）", async () => {
    const user = userEvent.setup()
    const { router } = await renderInRouter(
      <ChromeLink href="/sessions/abc">某一场</ChromeLink>,
      ["/"],
    )

    // click 的选项不会带上修饰键，要先真的按住 Ctrl
    await user.keyboard("{Control>}")
    await user.click(screen.getByRole("link", { name: "某一场" }))
    await user.keyboard("{/Control}")
    expect(router.history.location.href).toBe("/")
  })
})

describe("BackButton", () => {
  it("从站内进来时退回浏览器历史", async () => {
    const user = userEvent.setup()
    const { router } = await renderInRouter(<BackButton />, [
      "/streamers/433351?range=7",
      "/sessions/abc",
    ])

    await user.click(screen.getByRole("link", { name: "返回主播详情" }))
    expect(router.history.location.href).toBe("/streamers/433351?range=7")
    expect(router.history.canGoBack()).toBe(false)
  })

  it("没有站内历史时去主播名录", async () => {
    const user = userEvent.setup()
    const { router } = await renderInRouter(<BackButton />, ["/sessions/abc"])

    await user.click(screen.getByRole("link", { name: "返回主播详情" }))
    expect(router.history.location.href).toBe("/streamers")
  })
})

describe("TopBar", () => {
  it("默认左侧是站名、右侧是主题切换", async () => {
    await renderInRouter(<TopBar />, ["/"])

    expect(screen.getByRole("banner")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "万象台" })).toHaveAttribute("href", "/")
    expect(screen.getByRole("button", { name: "切换到深色模式" })).toBeInTheDocument()
  })

  it("可以换掉左侧内容并放入页面控件", async () => {
    await renderInRouter(
      <TopBar
        leading={<BackButton />}
        controls={
          <SegmentedControl
            options={[{ value: "all", label: "全部" }]}
            value="all"
            onChange={() => {}}
            aria-label="事件分类"
          />
        }
      />,
      ["/sessions/abc"],
    )

    expect(screen.queryByRole("link", { name: "万象台" })).not.toBeInTheDocument()
    expect(screen.getByRole("link", { name: "返回主播详情" })).toBeInTheDocument()
    expect(screen.getByRole("tablist", { name: "事件分类" })).toBeInTheDocument()
  })

  it("同时有导航与搜索栏时，搜索栏按网格定位在公告左侧，节点状态挂在品牌图标右下角", async () => {
    await renderInRouter(
      <QueryClientProvider client={newQueryClient()}>
        <TopBar
          nav={<nav aria-label="主导航">首页</nav>}
          controls={<SearchField value="" onChange={() => {}} aria-label="搜索主播" />}
          status
        />
      </QueryClientProvider>,
      ["/"],
    )

    const brandLink = screen.getByRole("link", { name: "万象台" })
    const brand = brandLink.parentElement
    const nav = screen.getByRole("navigation", { name: "主导航" }).parentElement
    const searchSlot = screen.getByRole("searchbox", { name: "搜索主播" }).closest(".row-start-2")
    const notice = screen.getByRole("button", { name: "公告" })

    expect(brand).toHaveClass("col-start-1", "row-start-1")
    expect(nav).toHaveClass("col-start-2", "row-start-1")
    expect(searchSlot).toHaveClass("md:col-start-3", "md:row-start-1", "md:justify-end")
    expect(searchSlot?.compareDocumentPosition(notice)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(searchSlot).not.toContainElement(notice)
    expect(brandLink.querySelector("[data-node-status]")).toBeInTheDocument()
    expect(screen.queryByText(/节点在线|节点离线|确认中/)).not.toBeInTheDocument()
  })
})

describe("ThemeToggle", () => {
  it("点击后切换 html 上的 dark 类和 data-theme，两者保持一致", async () => {
    const user = userEvent.setup()
    render(<ThemeToggle />)

    await user.click(screen.getByRole("button", { name: "切换到深色模式" }))
    expect(document.documentElement).toHaveClass("dark")
    expect(document.documentElement).toHaveAttribute("data-theme", "dark")
    expect(screen.getByRole("button", { name: "切换到浅色模式" })).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "切换到浅色模式" }))
    expect(document.documentElement).not.toHaveClass("dark")
    expect(document.documentElement).toHaveAttribute("data-theme", "light")
  })
})

describe("StatusBadge / StateView", () => {
  it("状态用文字加色点表示", () => {
    const { rerender } = render(<StatusBadge ended={false} />)
    expect(screen.getByText("进行中")).toBeInTheDocument()

    rerender(<StatusBadge ended />)
    expect(screen.getByText("已结束")).toBeInTheDocument()
  })

  it("加载态是带名称的 status，骨架行数可调", () => {
    const { container } = render(<StateView state="loading" rows={3} />)

    expect(screen.getByRole("status", { name: "正在加载" })).toBeInTheDocument()
    expect(container.querySelectorAll("[data-slot=skeleton]")).toHaveLength(3)
  })

  it("错误态是 alert，带说明和可做的操作", () => {
    render(
      <StateView
        state="error"
        title="归档暂时无法读取"
        description="服务没有响应"
        action={<button type="button">重试</button>}
      />,
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("归档暂时无法读取")
    expect(alert).toHaveTextContent("服务没有响应")
    expect(within(alert).getByRole("button", { name: "重试" })).toBeInTheDocument()
  })

  it("空态的标题层级可以调整，不跳级", () => {
    render(<StateView state="empty" title="尚无公开场次" headingLevel={3} />)

    expect(
      screen.getByRole("heading", { level: 3, name: "尚无公开场次" }),
    ).toBeInTheDocument()
  })
})

describe("ChromeSelect", () => {
  it("支持空字符串选项值映射与点击切换", async () => {
    const user = userEvent.setup()
    const onValueChange = vi.fn()
    render(
      <ChromeSelect
        aria-label="字幕版本"
        value=""
        onValueChange={onValueChange}
        options={[
          { value: "", label: "自动推荐" },
          { value: "v1", label: "版本一" },
        ]}
      />,
    )

    const trigger = screen.getByRole("combobox", { name: "字幕版本" })
    expect(trigger).toHaveTextContent("自动推荐")
    await user.click(trigger)
    await user.click(await screen.findByRole("option", { name: "版本一" }))
    expect(onValueChange).toHaveBeenCalledWith("v1")
  })
})
