import { QueryClientProvider } from "@tanstack/react-query"
import { RouterProvider, createMemoryHistory, createRouter } from "@tanstack/react-router"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { http, type RequestHandler } from "msw"
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest"
import { routeTree } from "@/routeTree.gen"
import { API_PATH, createApiMock, responses, signedIn } from "@/test/fixtures/api-handlers"
import { STREAMERS, taxonomyFixture } from "@/test/fixtures/api-overview"
import { librarySongId, OCCURRENCES } from "@/test/fixtures/api-songbook"
import { sessions } from "@/test/fixtures/api-sessions"
import { parseSearch, stringifySearch } from "@/lib/search-params"
import { newQueryClient } from "@/test/fixtures/query-client"
import type { RepertoireAdminSong } from "@/lib/api"

const mock = createApiMock()

beforeAll(() => mock.listen())
afterEach(() => mock.reset())
afterAll(() => mock.close())

const UID = STREAMERS[0].streamer_uid

function repertoireItems(): RepertoireAdminSong[] {
  return [
    {
      id: "30000000-0000-4000-8000-000000000001",
      streamer_uid: UID,
      library_song_id: librarySongId(1),
      title: "夜曲",
      artist: "周杰伦",
      language: "zh",
      tags: ["华语", "招牌"],
      remark: "原调可唱",
      clip_url: "https://www.bilibili.com/video/BV1xx411c7mD",
      featured: true,
      source: "recognized",
      hidden: false,
      sing_count: 5,
      session_count: 2,
      first_sung_at_ms: sessions[0].live_start_ms - 86_400_000,
      last_sung_at_ms: sessions[0].live_start_ms,
      created_at_ms: sessions[0].live_start_ms,
      updated_at_ms: sessions[0].live_start_ms,
    },
    {
      id: "30000000-0000-4000-8000-000000000002",
      streamer_uid: UID,
      library_song_id: null,
      title: "独家新歌",
      artist: "原创歌手",
      language: "zh",
      tags: ["原创"],
      remark: "仅限舰长点歌",
      clip_url: null,
      featured: false,
      source: "manual",
      hidden: false,
      sing_count: 0,
      session_count: 0,
      first_sung_at_ms: null,
      last_sung_at_ms: null,
      created_at_ms: sessions[0].live_start_ms,
      updated_at_ms: sessions[0].live_start_ms,
    },
  ]
}

async function renderAdmin(handlers: RequestHandler[] = [], role: "admin" | "contributor" = "admin") {
  mock.reset(
    ...handlers,
    http.get(API_PATH.adminMe, () => responses.ok({
      ...signedIn,
      account: { ...signedIn.account, role },
    })),
    http.get(API_PATH.adminStreamers, () => responses.ok({ streamers: STREAMERS })),
    http.get(API_PATH.streamerTaxonomy, () => responses.ok(taxonomyFixture())),
    http.get(API_PATH.adminRepertoire, () => {
      const items = repertoireItems()
      return responses.ok({
        streamer_uid: UID,
        total: items.length,
        active_count: items.length,
        hidden_count: 0,
        recognized_count: 1,
        manual_count: 1,
        import_count: 0,
        tags: ["华语", "招牌", "原创"],
        items,
      })
    }),
    http.get(API_PATH.adminSessions, () =>
      responses.ok({ sessions: [], total: 0, withdrawn: 0 }),
    ),
    http.get(API_PATH.songbookOccurrences, () =>
      responses.ok({ items: OCCURRENCES, next_cursor: null }),
    ),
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
}

describe("管理面板 · 主播歌单", () => {
  it("顶层不平铺主播歌单，贡献者看不到", async () => {
    await renderAdmin([], "contributor")
    expect(await screen.findByRole("button", { name: "我的提交" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "主播管理" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "主播歌单" })).not.toBeInTheDocument()
  })

  it("进入主播工作区后切到「歌单」，支持添加、导入、同步与查看历史演唱记录", async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = []
    await renderAdmin([
      http.post(API_PATH.adminRepertoire, async ({ request }) => {
        const body = await request.json()
        calls.push({ method: "POST", path: new URL(request.url).pathname, body })
        return responses.ok({ ...repertoireItems()[1], id: "30000000-0000-4000-8000-000000000003", title: "晴天", artist: "周杰伦" })
      }),
      http.post(API_PATH.adminRepertoireImport, async ({ request }) => {
        const body = await request.json()
        calls.push({ method: "POST", path: new URL(request.url).pathname, body })
        return responses.ok({ imported: 2, updated: 0, skipped: 0, invalid: 0, errors: [], total: 4 })
      }),
      http.post(API_PATH.adminRepertoireSync, async ({ request }) => {
        const body = await request.json()
        calls.push({ method: "POST", path: new URL(request.url).pathname, body })
        return responses.ok({ added: 1, linked: 0, total: 3 })
      }),
    ])
    const user = userEvent.setup()

    await user.click(await screen.findByRole("button", { name: /夜航星/ }))
    const contentNav = await screen.findByRole("group", { name: "主播内容导航" })
    await user.click(within(contentNav).getByRole("button", { name: "歌单" }))
    expect(await screen.findByText("夜曲")).toBeInTheDocument()
    expect(screen.getByText("独家新歌")).toBeInTheDocument()
    // 工作区内不重复展示「选择主播」下拉框
    expect(screen.queryByLabelText("选择主播")).not.toBeInTheDocument()

    // 同步历史识别
    await user.click(screen.getByRole("button", { name: "从历史演唱同步" }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/repertoire/sync"))).toBe(true))

    // 添加歌曲
    await user.click(screen.getByRole("button", { name: "添加歌曲" }))
    const createDialog = await screen.findByRole("dialog", { name: "添加歌单曲目" })
    await user.type(within(createDialog).getByLabelText("歌名"), "晴天")
    await user.type(within(createDialog).getByLabelText("歌手"), "周杰伦")
    await user.click(within(createDialog).getByRole("button", { name: "确认添加" }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith(`/streamers/${UID}/repertoire`))).toBe(true))

    // 批量导入
    await user.click(screen.getByRole("button", { name: "批量导入" }))
    const importDialog = await screen.findByRole("dialog", { name: "批量导入歌单" })
    await user.type(within(importDialog).getByLabelText("粘贴歌单内容（或由文件自动填充）"), "红豆 - 王菲\n后来 - 刘若英")
    await waitFor(() => expect(within(importDialog).getByRole("button", { name: "导入 2 首" })).toBeEnabled())
    await user.click(within(importDialog).getByRole("button", { name: "导入 2 首" }))
    await waitFor(() => expect(calls.some((c) => c.path.endsWith("/repertoire/import"))).toBe(true))

    // 点击已唱次数查看历史演唱记录
    await user.click(screen.getByRole("button", { name: /已唱 5 次/ }))
    const historyDialog = await screen.findByRole("dialog", { name: "《夜曲》的演唱记录" })
    expect(await within(historyDialog).findByText(OCCURRENCES[0].session_title)).toBeInTheDocument()
  })

  it("支持按主播配置公开页展示方式（分页 / 全量）与每页数量", async () => {
    const saved: unknown[] = []
    await renderAdmin([
      http.put(API_PATH.adminRepertoireSettings, async ({ request }) => {
        const body = await request.json()
        saved.push(body)
        return responses.ok({ streamer_uid: UID, ...(body as object) })
      }),
    ])
    const user = userEvent.setup()

    await user.click(await screen.findByRole("button", { name: /夜航星/ }))
    const contentNav = await screen.findByRole("group", { name: "主播内容导航" })
    await user.click(within(contentNav).getByRole("button", { name: "歌单" }))
    await screen.findByText("夜曲")

    const modeGroup = screen.getByRole("group", { name: "歌单展示方式" })
    await user.click(within(modeGroup).getByRole("button", { name: "分页展示" }))
    const sizeInput = screen.getByLabelText("每页数量")
    await user.clear(sizeInput)
    await user.type(sizeInput, "20")
    await user.click(screen.getByRole("button", { name: "保存设置" }))

    await waitFor(() =>
      expect(saved).toEqual([{ display_mode: "paginated", page_size: 20 }]),
    )
  })
})
