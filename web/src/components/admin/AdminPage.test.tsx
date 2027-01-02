import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { HttpResponse, http, type RequestHandler } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { signedIn, API_PATH, createApiMock, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture, taxonomyFixture } from "@/test/fixtures/api-overview"
import { sessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

/** 管理端的场次夹具：两场正常 + 一场已撤回。 */
function adminSessions(withdrawnIndex = 2) {
  return sessions.slice(0, 3).map((session, index) => ({
    ...session,
    withdrawn_at_ms: index === withdrawnIndex ? 1_797_000_000_000 : null,
  }))
}

interface Options {
  authenticated?: boolean
  role?: "contributor" | "admin" | "super_admin"
  setup?: boolean
  /** 各接口的响应。 */
  loginResponder?: RequestHandler
  withdrawResponder?: RequestHandler
  restoreResponder?: RequestHandler
}

async function renderAdmin(entry = "/admin", options: Options = {}) {
  const {
    authenticated = false,
    loginResponder,
    withdrawResponder,
    restoreResponder,
  } = options

  mock.reset(
    http.get(API_PATH.adminMe, () => responses.ok(authenticated
      ? { ...signedIn, account: { ...signedIn.account, role: options.role ?? "super_admin" } }
      : { authenticated: false, setup_required: options.setup ?? false })),
    http.get("*/api/v1/admin/submissions", () => responses.ok({ items: [], has_more: false })),
    loginResponder ??
      http.post("*/api/v1/admin/login", () => responses.ok(signedIn)),
    http.post("*/api/v1/admin/logout", () => new HttpResponse(null, { status: 204 })),
    http.get(API_PATH.adminSessions, ({ request }) => {
      const uid = new URL(request.url).searchParams.get("uid")
      const rows = adminSessions().filter((session) => !uid || session.streamer_uid === uid)
      return responses.ok({
        sessions: rows,
        total: rows.length,
        withdrawn: rows.filter((row) => row.withdrawn_at_ms !== null).length,
      })
    }),
    withdrawResponder ??
      http.delete("*/api/v1/admin/sessions/:id", () => new HttpResponse(null, { status: 204 })),
    restoreResponder ??
      http.post("*/api/v1/admin/sessions/:id/restore", () => new HttpResponse(null, { status: 204 })),
    http.get(API_PATH.adminStreamers, ({ request }) => {
      const q = new URL(request.url).searchParams.get("q")
      const streamers = STREAMERS.filter((s) => !q || s.streamer_name.includes(q) || s.streamer_uid === q)
      return responses.ok({ streamers })
    }),
    http.get(API_PATH.streamerTaxonomy, () => responses.ok(taxonomyFixture())),
    http.get(API_PATH.streamerProfile, ({ request }) => {
      const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
      return responses.ok(streamerProfileFixture(STREAMERS[0], days))
    }),
    http.put(API_PATH.adminProfile, () =>
      responses.ok({ streamer_uid: "433351", org: null, division: null }),
    ),
    http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })),
  )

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

const loginRequests = () =>
  mock.requests.filter((url) => url.pathname === "/api/v1/admin/login")
const adminSessionRequests = () =>
  mock.requests.filter((url) => url.pathname.startsWith("/api/v1/admin/sessions"))

describe("AdminLogin · 未登录", () => {
  it("未登录时显示密码框，不渲染管理面板", async () => {
    await renderAdmin()

    expect(await screen.findByRole("heading", { level: 1, name: "账号登录" })).toBeInTheDocument()
    expect(screen.getByLabelText("密码")).toHaveAttribute("type", "password")
    expect(screen.queryByRole("heading", { level: 1, name: "管理面板" })).not.toBeInTheDocument()
  })

  it("提交后把密码发给登录接口，成功后切到面板", async () => {
    const user = userEvent.setup()
    const bodies: unknown[] = []
    await renderAdmin("/admin", {
      loginResponder: http.post("*/api/v1/admin/login", async ({ request }) => {
        bodies.push(await request.json())
        return responses.ok(signedIn)
      }),
    })

    await user.type(await screen.findByLabelText("用户名"), "owner")
    await user.type(screen.getByLabelText("密码"), "hunter2")
    await user.click(screen.getByRole("button", { name: "登录" }))

    await waitFor(() => expect(bodies).toEqual([{ username: "owner", password: "hunter2" }]))
    expect(await screen.findByRole("heading", { level: 1, name: "管理面板" })).toBeInTheDocument()
  })

  it("密码错误时留在登录页，并说明原因", async () => {
    const user = userEvent.setup()
    await renderAdmin("/admin", {
      loginResponder: http.post("*/api/v1/admin/login", () =>
        new HttpResponse(null, { status: 401 }),
      ),
    })

    await user.type(await screen.findByLabelText("用户名"), "owner")
    await user.type(screen.getByLabelText("密码"), "wrong")
    await user.click(screen.getByRole("button", { name: "登录" }))

    expect(await screen.findByRole("alert")).toHaveTextContent("登录失败")
    expect(screen.getByRole("heading", { level: 1, name: "账号登录" })).toBeInTheDocument()
  })

  it("空密码不提交", async () => {
    await renderAdmin()

    expect(await screen.findByRole("button", { name: "登录" })).toBeDisabled()
    expect(loginRequests()).toHaveLength(0)
  })

  it("登录页说明访客无需账号", async () => {
    await renderAdmin()
    expect(await screen.findByText(/收藏主播无需登录/)).toBeInTheDocument()
  })
})

describe("AdminDashboard · 已登录", () => {
  it("首次初始化要求密钥和独立用户名密码", async () => {
    await renderAdmin("/admin", { setup: true })
    expect(await screen.findByLabelText("初始化密钥")).toHaveAttribute("type", "password")
    expect(screen.getByRole("button", { name: "创建并登录" })).toBeDisabled()
    expect(screen.getByLabelText("密码")).toHaveAttribute("autocomplete", "new-password")
  })

  it("贡献者仅看到自己的提交与设备，不加载管理名录", async () => {
    await renderAdmin("/admin?scope=all", { authenticated: true, role: "contributor" })
    expect(await screen.findByRole("button", { name: "我的提交" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "我的设备" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "账号管理" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "公告管理" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "全部场次" })).not.toBeInTheDocument()
    expect(adminSessionRequests()).toHaveLength(0)
  })

  it("管理员可管理提交，账号角色与审计入口仅对超管显示", async () => {
    await renderAdmin("/admin", { authenticated: true, role: "admin" })
    expect(await screen.findByRole("button", { name: "提交记录" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "账号管理" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "公告管理" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "操作日志" })).not.toBeInTheDocument()
  })

  it("超级管理员发布、编辑公告并二次确认删除", async () => {
    const user = userEvent.setup()
    await renderAdmin("/admin", { authenticated: true })
    const path = "*/api/v1/admin/announcements"
    const id = "73ec76bb-87de-4839-9d89-1bcdf0f13b16"
    const items: Array<{ id: string; revision: number; published_at_ms: number; title: string; body: string }> = []
    mock.server.use(
      http.get(path, () => responses.ok(items)),
      http.post(path, async ({ request }) => {
        const content = await request.json() as { title: string; body: string }
        items.push({ ...content, id, published_at_ms: 1796097600000, revision: 1 })
        return new HttpResponse(null, { status: 201 })
      }),
      http.put(`${path}/${id}`, async ({ request }) => {
        if (new URL(request.url).searchParams.get("revision") !== "1") return new HttpResponse(null, { status: 409 })
        Object.assign(items[0], await request.json(), { revision: 2 })
        return new HttpResponse(null, { status: 204 })
      }),
      http.delete(`${path}/${id}`, ({ request }) => {
        if (new URL(request.url).searchParams.get("revision") !== "2") return new HttpResponse(null, { status: 409 })
        items.pop()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const click = async (name: string) => user.click(await screen.findByRole("button", { name }))
    await click("公告管理")
    await click("发布公告")
    expect(screen.getByRole("button", { name: "确认发布" })).toBeDisabled()
    await user.type(screen.getByRole("textbox", { name: "标题" }), "  新功能  ")
    await user.type(screen.getByRole("textbox", { name: "正文" }), "可以查看字幕")
    await click("确认发布")
    expect(await screen.findByText("可以查看字幕")).toBeVisible()
    expect(items[0].title).toBe("新功能")
    await click("编辑")
    const input = screen.getByRole("textbox", { name: "正文" })
    expect(input).toHaveValue("可以查看字幕")
    await user.clear(input)
    await user.type(input, "更新后的正文")
    await click("保存修改")
    // 对话框关闭前，textarea 里也是这段文字；等它关掉再断言列表里的那一条
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(await screen.findByText("更新后的正文")).toBeVisible()
    await click("删除")
    expect(screen.getByRole("dialog")).toHaveTextContent("新功能")
    await click("取消")
    expect(items).toHaveLength(1)
    await click("删除")
    await click("确认删除")
    expect(await screen.findByText("暂无公告")).toBeVisible()
    expect(items).toHaveLength(0)
  })

  it("默认先选择主播，保留编辑归属入口", async () => {
    await renderAdmin("/admin", { authenticated: true })

    // 等页签本身出现：它只在面板真正渲染后才有（骨架里的 h1 是 sr-only 的）
    expect(await screen.findByRole("button", { name: "选择主播" })).toHaveAttribute(
      "aria-pressed",
      "true",
    )
    expect(await screen.findByText("夜航星")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "编辑归属" }).length).toBeGreaterThan(0)
  })

  it("从单个主播的场次返回全部主播，清除网址中的 UID", async () => {
    const user = userEvent.setup()
    const { router } = await renderAdmin("/admin", { authenticated: true })
    await user.click(await screen.findByRole("button", { name: /夜航星/ }))
    await screen.findByText("1 场，其中 0 场已撤回")
    await user.click(screen.getByRole("link", { name: "返回主播列表" }))

    expect(await screen.findByRole("heading", { name: "主播列表" })).toBeInTheDocument()
    expect(router.state.location.href).toBe("/admin")
    expect(screen.getAllByRole("listitem")).toHaveLength(STREAMERS.length)
  })

  it("直接打开主播场次也能通过主播管理回到主播列表", async () => {
    const user = userEvent.setup()
    const { router } = await renderAdmin("/admin?scope=433351", { authenticated: true })
    await screen.findByText("1 场，其中 0 场已撤回")
    expect(screen.getByRole("button", { name: "选择主播" })).toHaveAttribute("aria-pressed", "false")
    const contentNav = screen.getByRole("group", { name: "主播内容导航" })
    expect(within(contentNav).getByRole("button", { name: "场次" })).toHaveAttribute("aria-pressed", "true")
    expect(within(contentNav).getByRole("button", { name: "歌单" })).toBeInTheDocument()
    expect(within(contentNav).getByRole("button", { name: "演唱识别" })).toBeInTheDocument()
    expect(within(contentNav).queryByRole("button", { name: "曲库" })).not.toBeInTheDocument()
    expect(within(screen.getByRole("navigation", { name: "账号导航" })).getByRole("button", { name: "曲库" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "主播管理" }))
    expect(await screen.findByRole("heading", { name: "主播列表" })).toBeInTheDocument()
    expect(router.state.location.href).toBe("/admin")
  })

  it("在主播列表中输入未收录 UID 可直接进入该主播工作区", async () => {
    const user = userEvent.setup()
    const { router } = await renderAdmin("/admin", { authenticated: true })
    await screen.findByText("夜航星")
    await user.type(screen.getByLabelText("输入未收录主播 UID"), "999888")
    await user.click(screen.getByRole("button", { name: "进入" }))
    expect(await screen.findByRole("heading", { name: "UID 999888" })).toBeInTheDocument()
    expect(router.state.location.search.scope).toBe("999888")
  })

  it("点选主播后按 UID 查场次，切到全部场次时移除 UID", async () => {
    const user = userEvent.setup()
    const { router } = await renderAdmin("/admin", { authenticated: true })
    const row = await screen.findByRole("button", { name: /夜航星/ })
    expect(adminSessionRequests()).toHaveLength(0)
    await user.click(row)
    expect(await screen.findByText("1 场，其中 0 场已撤回")).toBeInTheDocument()
    expect(adminSessionRequests().at(-1)?.searchParams.get("uid")).toBe("433351")
    expect(router.state.location.search.scope).toBe("433351")
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    await user.click(screen.getByRole("button", { name: "全部场次" }))
    expect(await screen.findByText("3 场，其中 1 场已撤回")).toBeInTheDocument()
    expect(adminSessionRequests().at(-1)?.searchParams.has("uid")).toBe(false)
  })

  it("用首页搜索框选择主播，可以恢复已撤回的场次并返回名录", async () => {
    const user = userEvent.setup()
    await renderAdmin("/admin?scope=all", { authenticated: true })
    await user.type(await screen.findByRole("combobox", { name: "搜索主播" }), "小梦")
    await screen.findByRole("option", { name: /小梦不睡觉/ })
    await user.keyboard("{Enter}")
    expect(await screen.findByText("1 场，其中 1 场已撤回")).toBeInTheDocument()
    expect(adminSessionRequests().at(-1)?.searchParams.get("uid")).toBe(STREAMERS[2].streamer_uid)
    expect(screen.getByRole("button", { name: "恢复" })).toBeEnabled()
    expect(await screen.findByRole("heading", { name: "小梦不睡觉" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "编辑归属" }))
    expect(await screen.findByRole("dialog")).toHaveTextContent("小梦不睡觉")
    await user.keyboard("{Escape}")
    await user.click(screen.getByRole("button", { name: "选择主播" }))
    expect(await screen.findByText("夜航星")).toBeInTheDocument()
  })

  it("切到「全部场次」页签：列出场次、标出已撤回的那一场", async () => {
    const user = userEvent.setup()
    await renderAdmin("/admin", { authenticated: true })

    await user.click(await screen.findByRole("button", { name: "全部场次" }))

    // 三场都在（含撤回），其中一场带标记
    expect(await screen.findByText("已撤回")).toBeInTheDocument()
    const rows = screen.getAllByRole("listitem")
    expect(rows).toHaveLength(3)
    // 撤回的那一场给的是「恢复」，其余给「撤回」
    const restore = screen.getByRole("button", { name: "恢复" })
    expect(within(restore.closest("li") as HTMLElement).getByText("已撤回")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "撤回" })).toHaveLength(2)
  })

  it("撤回一场：调用 DELETE，并把已撤回数刷新", async () => {
    const user = userEvent.setup()
    const calls: string[] = []
    await renderAdmin("/admin", {
      authenticated: true,
      withdrawResponder: http.delete("*/api/v1/admin/sessions/:id", ({ request }) => {
        calls.push(new URL(request.url).pathname)
        return new HttpResponse(null, { status: 204 })
      }),
    })

    await user.click(await screen.findByRole("button", { name: "全部场次" }))
    const withdrawButtons = await screen.findAllByRole("button", { name: "撤回" })
    await user.click(withdrawButtons[0])

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatch(/^\/api\/v1\/admin\/sessions\//)
    // 列表被重新拉取（失效后自动重取）
    await waitFor(() =>
      expect(adminSessionRequests().filter((url) => url.pathname === "/api/v1/admin/sessions").length)
        .toBeGreaterThan(1),
    )
  })

  it("恢复一场：调用 restore 接口", async () => {
    const user = userEvent.setup()
    const calls: string[] = []
    await renderAdmin("/admin", {
      authenticated: true,
      restoreResponder: http.post("*/api/v1/admin/sessions/:id/restore", ({ request }) => {
        calls.push(new URL(request.url).pathname)
        return new HttpResponse(null, { status: 204 })
      }),
    })

    await user.click(await screen.findByRole("button", { name: "全部场次" }))
    await user.click(await screen.findByRole("button", { name: "恢复" }))

    await waitFor(() => expect(calls).toHaveLength(1))
    expect(calls[0]).toMatch(/\/restore$/)
  })

  it("操作失败时说明原因", async () => {
    const user = userEvent.setup()
    await renderAdmin("/admin", {
      authenticated: true,
      withdrawResponder: http.delete("*/api/v1/admin/sessions/:id", () => responses.notFound()),
    })

    await user.click(await screen.findByRole("button", { name: "全部场次" }))
    const withdrawButtons = await screen.findAllByRole("button", { name: "撤回" })
    await user.click(withdrawButtons[0])

    expect(await screen.findByRole("alert")).toHaveTextContent("已经不在了")
  })

  it("退出登录会调用登出接口并回到登录页", async () => {
    const user = userEvent.setup()
    const { router } = await renderAdmin("/admin", { authenticated: true })

    await user.click(await screen.findByRole("button", { name: "退出登录" }))

    await waitFor(() =>
      expect(mock.requests.some((url) => url.pathname === "/api/v1/admin/logout")).toBe(true),
    )
    await waitFor(() => expect(router.state.location.pathname).toBe("/admin"))
  })

  it("提供回到公开站的链接", async () => {
    await renderAdmin("/admin", { authenticated: true })
    expect(await screen.findByRole("link", { name: "回到公开站" })).toHaveAttribute("href", "/")
  })
})

describe("管理页 · 会话自检", () => {
  it("自检还没回来时显示骨架，不先闪登录框", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    mock.reset(
      http.get(API_PATH.adminMe, async () => {
        await gate
        return responses.ok(signedIn)
      }),
    )
    const queryClient = newQueryClient()
    const router = createRouter({
      routeTree,
      history: createMemoryHistory({ initialEntries: ["/admin"] }),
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

    expect(await screen.findByRole("status", { name: "正在加载" })).toBeInTheDocument()
    expect(screen.queryByRole("heading", { level: 1, name: "账号登录" })).not.toBeInTheDocument()
    release()
  })
})
