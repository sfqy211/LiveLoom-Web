import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http } from "msw"
import { routeTree } from "@/routeTree.gen"
import { useEffect, useState } from "react"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { API_PATH, createApiMock, requestsTo, responses } from "@/test/fixtures/api-handlers"
import {
  makeSessions,
  sessionId,
  sessions,
  SUPER_LONG_TITLE,
} from "@/test/fixtures/api-sessions"
import type { DirectorySearch, SessionSummary } from "@/lib/api"
import { formatDay, formatDayLabel } from "@/lib/format"
import { DirectoryPage } from "./DirectoryPage"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

/**
 * 贴近后端规则的列表替身：主播名子串（不区分大小写）或精确 UID；日期是北京时间的开播日。
 * 页面测的是筛选的接线，替身要真的会筛，断言才有意义。
 */
function archiveHandler(list: SessionSummary[] = sessions) {
  return http.get(API_PATH.list, ({ request }) => {
    const params = new URL(request.url).searchParams
    const streamer = params.get("streamer")?.toLowerCase()
    const date = params.get("date")
    const matched = list.filter(
      (item) =>
        (!streamer ||
          item.streamer_name.toLowerCase().includes(streamer) ||
          item.streamer_uid === streamer) &&
        (!date || formatDay(item.live_start_ms) === date),
    )
    return responses.ok({ sessions: matched })
  })
}

const newQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })

/** 用真实的路由树打开目录页：validateSearch、head、navigate 的接线都在被测范围内。 */
async function openDirectory(entry = "/", listHandler = archiveHandler()) {
  mock.reset(listHandler)
  const queryClient = newQueryClient()
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [entry] }),
    context: { queryClient },
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { router }
}

/**
 * 场次行里的文字都是嵌套的（jest-dom 的 toHaveTextContent 只看直接子文本节点），所以自己取。
 * 两种取法对应两类读者：肉眼看到的，和读屏软件读到的。
 */
function textWithout(element: HTMLElement, selector: string): string {
  const clone = element.cloneNode(true) as HTMLElement
  clone.querySelectorAll(selector).forEach((node) => node.remove())
  return (clone.textContent ?? "").replace(/\s+/g, " ")
}

/** 肉眼看到的文字：去掉只念给读屏的那部分。 */
function visibleText(element: HTMLElement): string {
  return textWithout(element, ".sr-only")
}

/** 读屏软件读到的文字：去掉 aria-hidden 的装饰。 */
function spokenText(element: HTMLElement): string {
  return textWithout(element, '[aria-hidden="true"]')
}

/** 整块文字，用在 StateView 这种纯文案块上。 */
function textOf(element: HTMLElement): string {
  return (element.textContent ?? "").replace(/\s+/g, " ")
}

const searchBox = () => screen.getByRole("searchbox", { name: "搜索主播" })
const listRequests = () => requestsTo(mock.requests, "/api/v1/sessions")

describe("DirectoryPage · normal", () => {
  it("先出骨架，数据到了之后按北京时间的日期分组列出，一页只有一个 h1", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const { router } = await openDirectory(
      "/",
      http.get(API_PATH.list, async () => {
        await gate
        return responses.ok({ sessions })
      }),
    )

    expect(await screen.findByRole("status", { name: "正在加载" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1, name: "归档" })).toBeInTheDocument()
    expect(screen.getByText("按主播或开播日期找到那一场直播，再回看当时的弹幕。")).toBeInTheDocument()
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
    // 外壳已经提供了 <main>，页面自己不再包一层
    expect(screen.getAllByRole("main")).toHaveLength(1)

    release()

    const headings = await screen.findAllByRole("heading", { level: 2 })
    expect(headings.map((heading) => heading.textContent)).toEqual([
      formatDayLabel("2026-12-13"),
      formatDayLabel("2026-12-12"),
      formatDayLabel("2025-12-31"),
    ])
    expect(screen.getAllByRole("listitem")).toHaveLength(sessions.length)
    expect(headings[0].querySelector("time")).toHaveAttribute("dateTime", "2026-12-13")
    expect(screen.getByText("5 场")).toBeInTheDocument()

    expect(listRequests()[0].searchParams.get("limit")).toBe("200")
    // 没动过筛选，地址保持干净
    expect(router.state.location.search).toEqual({})
  })

  it("writes the page title through the route head", async () => {
    await openDirectory()
    await screen.findAllByRole("listitem")

    expect(document.title).toBe("直播归档 · 万象台")
  })

  it("shows a finished session with its streamer, time range, state and numbers", async () => {
    await openDirectory()
    await screen.findAllByRole("listitem")

    const link = screen.getByRole("link", { name: /周末歌回：点歌、聊天/ })
    expect(link).toHaveAttribute("href", `/sessions/${sessionId(1)}`)

    const text = visibleText(link)
    expect(text).toContain("夜航星")
    expect(text).toContain("18:47 → 20:38")
    expect(text).toContain("已结束")
    expect(text).toContain("341 条事件")
    // 过万的数字按 formatCount 压缩
    expect(text).toContain("观看 4.6 万")
    expect(text).toContain("点赞 4.4 万")

    // 读屏听不到装饰性的箭头，听到的是「到」
    const spoken = spokenText(link)
    expect(spoken).toContain("18:47到20:38")
    expect(spoken).not.toContain("→")
    expect(spoken).not.toContain("·")
    // 标题是这一行的 h3，接在日期的 h2 之后
    expect(within(link).getByRole("heading", { level: 3 }).textContent).toBe(
      "周末歌回：点歌、聊天，还有没写完的编曲",
    )
    expect(link.querySelectorAll("time")).toHaveLength(2)
  })
})

describe("DirectoryPage · boundary", () => {
  it("says recorded-until for a live session and marks it as in progress", async () => {
    await openDirectory()
    await screen.findAllByRole("listitem")

    const live = screen.getByRole("link", { name: /FURIA vs NaVi/ })

    expect(visibleText(live)).toContain("12:45 → 记录至 21:18")
    expect(textOf(live)).toContain("进行中")
    expect(spokenText(live)).toContain("12:45开始，记录至 21:18")
  })

  it("hides watched and likes that were never captured but keeps a real zero", async () => {
    await openDirectory()
    await screen.findAllByRole("listitem")

    const partial = visibleText(screen.getByRole("link", { name: /纯硬 实力/ }))
    expect(partial).toContain("观看 248")
    expect(partial).not.toContain("点赞")

    // 观看和点赞都没采到的那一场（标题长到要截断的那一场）
    const none = visibleText(screen.getByRole("link", { name: /12月13日的歌回/ }))
    expect(none).toContain("865 条事件")
    expect(none).not.toContain("观看")
    expect(none).not.toContain("点赞")

    const zero = visibleText(screen.getByRole("link", { name: /打AI试试看/ }))
    expect(zero).toContain("点赞 0")
  })

  it("marks a session that ends after midnight", async () => {
    await openDirectory()
    await screen.findAllByRole("listitem")

    const text = visibleText(screen.getByRole("link", { name: /小叶子全职带粉/ }))

    expect(text).toContain("22:04 → 次日 11:16")
  })

  it("keeps a long title readable: clamped to two lines but complete for assistive tech", async () => {
    await openDirectory()
    await screen.findAllByRole("listitem")

    const link = screen.getByRole("link", { name: new RegExp(SUPER_LONG_TITLE.slice(0, 12)) })
    const title = within(link).getByRole("heading", { level: 3 })

    expect(title).toHaveClass("line-clamp-2")
    expect(title.textContent).toBe(SUPER_LONG_TITLE)
  })

  it("tells the visitor the list is capped when the result reaches 200 sessions", async () => {
    await openDirectory("/", archiveHandler(makeSessions(200)))

    expect(
      await screen.findByText(
        "只显示最近 200 场，请缩小范围。按主播或日期筛选之后，才能看到更早的场次。",
      ),
    ).toBeInTheDocument()
    expect(screen.getAllByRole("listitem")).toHaveLength(200)
  })

  it("does not show the cap notice below the limit", async () => {
    await openDirectory("/", archiveHandler(makeSessions(199)))

    expect(await screen.findAllByRole("listitem")).toHaveLength(199)
    expect(screen.queryByText(/只显示最近 200 场/)).not.toBeInTheDocument()
  })

  it("does not let a pending keyword write the filters back after clearing them", async () => {
    const user = userEvent.setup()
    const entry = `/?streamer=${encodeURIComponent("查无此人")}`
    const { router } = await openDirectory(entry)

    // 刚打完字、防抖还没触发就点「清除筛选」
    await user.type(searchBox(), "夜航")
    await user.click(screen.getByRole("button", { name: "清除筛选" }))
    await waitFor(() => expect(router.state.location.search).toEqual({}))

    // 等过防抖窗口：待提交的关键词不能把条件又写回来
    await new Promise((resolve) => setTimeout(resolve, 450))
    expect(router.state.location.search).toEqual({})
    expect(searchBox()).toHaveValue("")
  })

  it("drops invalid conditions from the URL and still opens", async () => {
    const { router } = await openDirectory(`/?date=2026-02-30&streamer=${encodeURIComponent("夜航星")}`)

    expect(await screen.findAllByRole("listitem")).toHaveLength(1)
    expect(router.state.location.search).toEqual({ streamer: "夜航星" })
    expect(searchBox()).toHaveValue("夜航星")
    expect(listRequests()[0].searchParams.get("streamer")).toBe("夜航星")
    expect(listRequests()[0].searchParams.has("date")).toBe(false)
    expect(screen.getByRole("button", { name: "按日期筛选" })).toBeInTheDocument()
  })
})

describe("DirectoryPage · search box and URL", () => {
  it("waits for a pause in typing before writing the keyword to the URL, without losing characters", async () => {
    const user = userEvent.setup()
    const { router } = await openDirectory()
    await screen.findAllByRole("listitem")
    const requestsBefore = listRequests().length

    await user.type(searchBox(), "夜航星")

    // 防抖窗口内地址还没变，输入框里的字已经都在了
    expect(searchBox()).toHaveValue("夜航星")
    expect(router.state.location.search).toEqual({})

    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航星" }))
    expect(searchBox()).toHaveValue("夜航星")
    await waitFor(() =>
      expect(listRequests().slice(requestsBefore).map((url) => url.searchParams.get("streamer"))).toEqual([
        "夜航星",
      ]),
    )
  })

  it("lets a keyword typed across the debounce window keep growing", async () => {
    const user = userEvent.setup()
    const { router } = await openDirectory()
    await screen.findAllByRole("listitem")

    await user.type(searchBox(), "夜航")
    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航" }))
    await user.type(searchBox(), "星")

    expect(searchBox()).toHaveValue("夜航星")
    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航星" }))
    expect(searchBox()).toHaveValue("夜航星")
  })

  it("does not turn blank input into a filter", async () => {
    const user = userEvent.setup()
    const { router } = await openDirectory()
    await screen.findAllByRole("listitem")

    await user.type(searchBox(), "   ")

    await new Promise((resolve) => setTimeout(resolve, 450))
    expect(router.state.location.search).toEqual({})
    expect(screen.getByRole("button", { name: "清除全部筛选条件" })).toBeDisabled()
  })

  it("commits at once when Enter is pressed", async () => {
    const user = userEvent.setup()
    const { router } = await openDirectory()
    await screen.findAllByRole("listitem")

    await user.type(searchBox(), "夜航星{Enter}")

    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航星" }))
  })

  it("replaces the current history entry for a keyword but pushes one for a date, so back keeps the keyword", async () => {
    const user = userEvent.setup()
    const { router } = await openDirectory()
    await screen.findAllByRole("listitem")

    await user.type(searchBox(), "夜航星")
    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航星" }))

    await user.click(screen.getByRole("button", { name: "按日期筛选" }))
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "今天" }))
    const today = formatArchiveDay(Date.now())
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ streamer: "夜航星", date: today }),
    )
    expect(
      screen.getByRole("button", { name: `按日期筛选，当前选中 ${formatDayLabel(today)}` }),
    ).toBeInTheDocument()

    act(() => {
      router.history.back()
    })
    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航星" }))
    expect(searchBox()).toHaveValue("夜航星")

    // 关键词那一步是替换：再后退没有更早的记录可回，关键词仍然在
    await new Promise((resolve) => setTimeout(resolve, 50))
    act(() => {
      router.history.back()
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(router.state.location.search).toEqual({ streamer: "夜航星" })
  })

  it("clears the keyword and the date together and empties the search box", async () => {
    const user = userEvent.setup()
    const entry = `/?streamer=${encodeURIComponent("夜航星")}&date=2026-12-13`
    const { router } = await openDirectory(entry)

    expect(await screen.findAllByRole("listitem")).toHaveLength(1)
    expect(searchBox()).toHaveValue("夜航星")
    const clear = screen.getByRole("button", { name: "清除全部筛选条件" })
    expect(clear).toBeEnabled()

    await user.click(clear)

    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(searchBox()).toHaveValue("")
    expect(clear).toBeDisabled()
    expect(await screen.findAllByRole("listitem")).toHaveLength(sessions.length)
    expect(screen.getByRole("button", { name: "按日期筛选" })).toBeInTheDocument()
  })

  it("follows the URL when it is changed from outside the search box", async () => {
    const user = userEvent.setup()
    const { router } = await openDirectory()
    await screen.findAllByRole("listitem")
    await user.type(searchBox(), "夜航星")
    await waitFor(() => expect(router.state.location.search).toEqual({ streamer: "夜航星" }))

    // 相当于别的入口带着新的地址跳进来
    await act(async () => {
      await router.navigate({ to: "/", search: { streamer: "小椰子" } })
    })

    expect(searchBox()).toHaveValue("小椰子")
    await act(async () => {
      await router.navigate({ to: "/", search: {} })
    })
    expect(searchBox()).toHaveValue("")
  })
})

/**
 * 把「URL 的回显」攥在测试手里：页面把关键词交出去之后，由测试决定 URL 什么时候才更新。
 * 这样才能确定地复现「提交之后、回显之前用户又继续输入」的时序。
 */
function KeywordHarness({
  onReady,
  commits,
}: {
  onReady: (echo: (next: DirectorySearch) => void) => void
  commits: Array<string | undefined>
}) {
  const [filters, setFilters] = useState<DirectorySearch>({})

  useEffect(() => {
    onReady(setFilters)
  }, [onReady])

  return (
    <DirectoryPage
      filters={filters}
      onKeywordCommit={(keyword) => commits.push(keyword)}
      onDateChange={() => undefined}
      onClear={() => undefined}
    />
  )
}

async function renderKeywordHarness() {
  const queryClient = newQueryClient()
  const commits: Array<string | undefined> = []
  let echo: (next: DirectorySearch) => void = () => undefined
  const router = createRouter({
    routeTree: createRootRoute({
      component: () => <KeywordHarness onReady={(next) => (echo = next)} commits={commits} />,
    }),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    context: { queryClient },
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await screen.findAllByRole("listitem")
  return { commits, echo: (next: DirectorySearch) => act(() => echo(next)) }
}

describe("DirectoryPage · search box against URL echoes", () => {
  it("does not let the echo of an older keyword wipe characters typed after the commit", async () => {
    const user = userEvent.setup()
    const { commits, echo } = await renderKeywordHarness()

    await user.type(searchBox(), "夜航")
    await waitFor(() => expect(commits).toEqual(["夜航"]))
    await user.type(searchBox(), "星")
    expect(searchBox()).toHaveValue("夜航星")

    // 旧关键词的回显这时才到：新打的「星」不能被冲掉
    echo({ streamer: "夜航" })
    expect(searchBox()).toHaveValue("夜航星")

    await waitFor(() => expect(commits).toEqual(["夜航", "夜航星"]))
    echo({ streamer: "夜航星" })
    expect(searchBox()).toHaveValue("夜航星")
  })

  it("resets the search box when the URL changes for another reason", async () => {
    const user = userEvent.setup()
    const { commits, echo } = await renderKeywordHarness()

    await user.type(searchBox(), "夜航星")
    await waitFor(() => expect(commits).toEqual(["夜航星"]))
    echo({ streamer: "夜航星" })
    expect(searchBox()).toHaveValue("夜航星")

    echo({})
    expect(searchBox()).toHaveValue("")
  })

  it("keeps typing that happened while a commit was still waiting for its echo", async () => {
    const user = userEvent.setup()
    const { commits, echo } = await renderKeywordHarness()

    await user.type(searchBox(), "夜航")
    await waitFor(() => expect(commits).toEqual(["夜航"]))
    await user.type(searchBox(), "星")
    await user.type(searchBox(), "星")

    // 回显到达时本地已经多打了两个字
    echo({ streamer: "夜航" })
    expect(searchBox()).toHaveValue("夜航星星")

    await waitFor(() => expect(commits).toEqual(["夜航", "夜航星星"]))
  })
})

describe("DirectoryPage · switching filters", () => {
  it("keeps the previous list on screen with a small indicator instead of flashing a skeleton", async () => {
    const user = userEvent.setup()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const filtered = sessions.filter((item) => item.streamer_name === "夜航星")
    await openDirectory(
      "/",
      http.get(API_PATH.list, async ({ request }) => {
        if (new URL(request.url).searchParams.has("streamer")) {
          await gate
          return responses.ok({ sessions: filtered })
        }
        return responses.ok({ sessions })
      }),
    )
    await screen.findAllByRole("listitem")

    await user.type(searchBox(), "夜航星")

    expect(await screen.findByRole("status", { name: "正在更新" })).toBeInTheDocument()
    // 旧列表还在原地，没有闪成骨架屏
    expect(screen.getAllByRole("listitem")).toHaveLength(sessions.length)
    expect(screen.queryByRole("status", { name: "正在加载" })).not.toBeInTheDocument()

    release()
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(filtered.length))
    expect(screen.queryByRole("status", { name: "正在更新" })).not.toBeInTheDocument()
  })
})

describe("DirectoryPage · empty", () => {
  it("says nothing is archived yet when there are no filters, without offering to clear them", async () => {
    await openDirectory("/", archiveHandler([]))

    expect(await screen.findByRole("heading", { level: 2, name: "还没有归档的直播" })).toBeInTheDocument()
    expect(screen.getByText("有主播开播并且被录下来之后，这里会按开播日期列出每一场。")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "清除筛选" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "清除全部筛选条件" })).toBeDisabled()
  })

  it("says nothing matched under the current filters and offers to clear them", async () => {
    const user = userEvent.setup()
    const entry = `/?streamer=${encodeURIComponent("查无此人")}&date=2026-12-12`
    const { router } = await openDirectory(entry)

    expect(await screen.findByRole("heading", { level: 2, name: "没有找到匹配的场次" })).toBeInTheDocument()
    expect(
      screen.getByText(
        `没有找到名字里带「查无此人」、开播日期是 ${formatDayLabel("2026-12-12")}（2026-12-12）的场次。可以换个条件再试，或者清除筛选查看全部。`,
      ),
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "清除筛选" }))

    await waitFor(() => expect(router.state.location.search).toEqual({}))
    expect(await screen.findAllByRole("listitem")).toHaveLength(sessions.length)
  })
})

describe("DirectoryPage · errors", () => {
  it.each([
    { label: "断网", respond: () => responses.networkFailure(), title: "连不上归档服务" },
    { label: "502", respond: () => responses.badGateway(), title: "归档服务暂时不可用" },
    {
      label: "500",
      respond: () => HttpResponse.json({ error: "boom" }, { status: 500 }),
      title: "归档服务出了点问题",
    },
    { label: "422", respond: () => responses.invalid("invalid date"), title: "筛选条件没有被接受" },
    { label: "404", respond: () => responses.notFound(), title: "归档接口不在了" },
    { label: "数据格式不符", respond: () => responses.ok({ sessions: {} }), title: "归档数据读不懂" },
  ])("$label：说明原因，并且一定有重试", async ({ respond, title }) => {
    await openDirectory(
      "/",
      http.get(API_PATH.list, respond),
    )

    const alert = await screen.findByRole("alert")
    expect(within(alert).getByRole("heading", { level: 2 })).toHaveTextContent(title)
    expect(within(alert).getByRole("button", { name: "重试" })).toBeInTheDocument()
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })

  it("names the status code and calls the failure temporary when the service is unavailable", async () => {
    await openDirectory("/", http.get(API_PATH.list, () => responses.badGateway()))

    const alert = await screen.findByRole("alert")
    expect(textOf(alert)).toContain("HTTP 502")
    expect(textOf(alert)).toContain("稍后重试通常就能恢复")
  })

  it("offers to clear the filters next to retry when the filters were rejected", async () => {
    const entry = `/?streamer=${encodeURIComponent("夜航星")}`
    await openDirectory(entry, http.get(API_PATH.list, () => responses.invalid("invalid date")))

    const alert = await screen.findByRole("alert")
    expect(within(alert).getByRole("button", { name: "重试" })).toBeInTheDocument()
    expect(within(alert).getByRole("button", { name: "清除筛选" })).toBeInTheDocument()
  })

  it("recovers after retry once the service answers again", async () => {
    const user = userEvent.setup()
    let failing = true
    await openDirectory(
      "/",
      http.get(API_PATH.list, () => (failing ? responses.badGateway() : responses.ok({ sessions }))),
    )
    const alert = await screen.findByRole("alert")

    failing = false
    await user.click(within(alert).getByRole("button", { name: "重试" }))

    expect(await screen.findAllByRole("listitem")).toHaveLength(sessions.length)
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})
