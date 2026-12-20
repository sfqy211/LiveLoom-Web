import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { API_PATH, createApiMock, responses } from "@/test/fixtures/api-handlers"
import { STREAMERS, streamerProfileFixture, taxonomyFixture } from "@/test/fixtures/api-overview"
import { sessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"

/**
 * 归属编辑现在只存在于管理面板（`/admin`）。这里用真实的 `/admin` 路由：
 * 先让 `/admin/me` 返回已登录，面板就会直接渲染出来。
 */
const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

function newQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })
}

/** 名录 + 汇总 + 详情 + 场次，全部走替身。 */
function handlers(writeHandler = http.put(API_PATH.adminProfile, () => responses.ok({}))) {
  return [
    http.get(API_PATH.adminMe, () => responses.ok({ authenticated: true })),
    http.get(API_PATH.adminStreamers, () => responses.ok({ streamers: STREAMERS })),
    http.get(API_PATH.streamerTaxonomy, () => responses.ok(taxonomyFixture())),
    http.get(API_PATH.streamerProfile, ({ request }) => {
      const days = Number(new URL(request.url).searchParams.get("days") ?? 365)
      return responses.ok(streamerProfileFixture(STREAMERS[0], days))
    }),
    http.get(API_PATH.list, () => responses.ok({ sessions, total: sessions.length })),
    writeHandler,
  ]
}

async function openRoster(writeHandler?: Parameters<typeof handlers>[0]) {
  mock.reset(...handlers(writeHandler))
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
  // 面板标题出现即代表会话已生效、列表也渲染出来了
  await screen.findByRole("heading", { level: 1, name: "管理面板" })
  await screen.findByText("夜航星")
  return { router }
}

/** 找到某位主播那一行里的「编辑归属」按钮。 */
function editButton(name: string): HTMLElement {
  const row = screen.getByText(name).closest("li")
  if (!row) throw new Error(`no row for ${name}`)
  return within(row as HTMLElement).getByRole("button", { name: "编辑归属" })
}

describe("ClassificationDialog · 打开与预填", () => {
  it("点编辑按钮打开对话框，两个输入预填当前归属", async () => {
    const user = userEvent.setup()
    await openRoster()

    await user.click(editButton("夜航星"))

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByRole("heading", { name: "所属与分区" })).toBeInTheDocument()
    expect(within(dialog).getByLabelText("所属社团")).toHaveValue("夜航社")
    expect(within(dialog).getByLabelText(/^分区/)).toHaveValue("歌势")
  })

  it("未分类的主播：社团输入为空，分区仍然有值", async () => {
    const user = userEvent.setup()
    await openRoster()

    await user.click(editButton("小梦不睡觉"))

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByLabelText("所属社团")).toHaveValue("")
    expect(within(dialog).getByLabelText(/^分区/)).toHaveValue("杂谈")
  })

  it("选中已有社团时给出它用过的分区", async () => {
    const user = userEvent.setup()
    await openRoster()

    await user.click(editButton("赛事频道"))
    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByText("用过的分区")).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "电竞" })).toBeInTheDocument()
  })
})

describe("ClassificationDialog · 保存", () => {
  it("保存时把两个字段一起提交给写接口", async () => {
    const user = userEvent.setup()
    const writes: Array<{ uid: string; body: unknown }> = []
    await openRoster(
      http.put(API_PATH.adminProfile, async ({ request, params }) => {
        writes.push({ uid: String(params.uid), body: await request.json() })
        return responses.ok({ streamer_uid: params.uid, org: "新社团", division: "新分区" })
      }),
    )

    await user.click(editButton("夜航星"))
    const dialog = await screen.findByRole("dialog")
    await user.clear(within(dialog).getByLabelText("所属社团"))
    await user.type(within(dialog).getByLabelText("所属社团"), "新社团")
    await user.clear(within(dialog).getByLabelText(/^分区/))
    await user.type(within(dialog).getByLabelText(/^分区/), "新分区")
    await user.click(within(dialog).getByRole("button", { name: "保存" }))

    await waitFor(() => expect(writes).toHaveLength(1))
    // 编辑归属不带 avatar_url：后端保留录制端抓到的头像，不会被这里抹掉。
    expect(writes[0]).toEqual({
      uid: "433351",
      body: { org: "新社团", division: "新分区" },
    })
  })

  it("清空社团 = 未分类：提交 null，分区可以保留", async () => {
    const user = userEvent.setup()
    const writes: Array<{ body: unknown }> = []
    await openRoster(
      http.put(API_PATH.adminProfile, async ({ request }) => {
        writes.push({ body: await request.json() })
        return responses.ok({})
      }),
    )

    await user.click(editButton("夜航星"))
    const dialog = await screen.findByRole("dialog")
    await user.clear(within(dialog).getByLabelText("所属社团"))
    await user.click(within(dialog).getByRole("button", { name: "保存" }))

    await waitFor(() => expect(writes).toHaveLength(1))
    expect(writes[0].body).toEqual({ org: null, division: "歌势" })
  })

  it("保存成功后关闭对话框", async () => {
    const user = userEvent.setup()
    await openRoster()

    await user.click(editButton("夜航星"))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "保存" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("保存失败时留在对话框里说明原因", async () => {
    const user = userEvent.setup()
    await openRoster(
      http.put(API_PATH.adminProfile, () => responses.invalid("org too long")),
    )

    await user.click(editButton("夜航星"))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "保存" }))

    const alert = await within(dialog).findByRole("alert")
    expect(alert).toHaveTextContent("社团或分区名太长")
    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("取消不发请求", async () => {
    const user = userEvent.setup()
    const writes: unknown[] = []
    await openRoster(
      http.put(API_PATH.adminProfile, async ({ request }) => {
        writes.push(await request.json())
        return responses.ok({})
      }),
    )

    await user.click(editButton("夜航星"))
    const dialog = await screen.findByRole("dialog")
    await user.click(within(dialog).getByRole("button", { name: "取消" }))

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(writes).toHaveLength(0)
  })
})
