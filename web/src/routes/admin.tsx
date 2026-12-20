import { AdminDashboard, AdminLogin } from "@/components/admin"
import { PageContainer, StateView } from "@/components/glass"
import { parseStreamerUid, useAdminLogout, useAdminSession } from "@/lib/api"
import { createFileRoute, useNavigate } from "@tanstack/react-router"

/**
 * 管理入口。
 *
 * 会话是否存在由服务端说了算（`GET /api/v1/admin/me`），前端不缓存任何凭据：
 * - 未登录 → 登录表单；
 * - 已登录 → 管理面板；
 * - 自检还没回来 → 骨架，不要先闪一下登录框。
 *
 * 页面上不放「管理」链接：知道 `/admin` 这个地址的人才用得到它。
 */
function AdminRoute() {
  const { scope } = Route.useSearch()
  const session = useAdminSession()
  const logout = useAdminLogout()
  const navigate = useNavigate()

  if (session.isPending) {
    return (
      <PageContainer>
        <h1 className="sr-only">管理面板</h1>
        <div className="pt-8">
          <StateView state="loading" rows={4} />
        </div>
      </PageContainer>
    )
  }

  // 自检失败（服务不可用）时也当作未登录：至少能让管理员看到错误之外的登录框，
  // 真正的失败会在登录时再次报出来。
  if (session.data?.authenticated) {
    return (
      <AdminDashboard
        scope={scope}
        onSelect={(next) => void navigate({ to: "/admin", search: { scope: next } })}
        onLogout={() => {
          logout.mutate(undefined, {
            // 不管服务端是不是成功，本地都回到登录态；cookie 由服务端清
            onSettled: () => navigate({ to: "/admin", search: {} }),
          })
        }}
      />
    )
  }

  // 登录成功后 `useAdminLogin` 已经把会话写进缓存，这里不需要再 refetch：
  // 重新请求反而可能拿到一个还没提交 cookie 的旧响应。
  return <AdminLogin onAuthenticated={() => undefined} />
}

export const Route = createFileRoute("/admin")({
  validateSearch: (search): { scope?: string } => {
    const scope = search.scope
    if (typeof scope !== "string") return {}
    return scope === "all" || parseStreamerUid(scope) ? { scope } : {}
  },
  head: () => ({
    meta: [
      { title: "管理面板 · 万象台" },
      // 管理页不该被搜索引擎收录
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminRoute,
})
