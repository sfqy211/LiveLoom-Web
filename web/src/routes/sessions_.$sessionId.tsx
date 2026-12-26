import {
  SessionDetailPage,
  SessionNotFound,
  toCategoryFilter,
  toSearchCategory,
} from "@/components/session"
import { parseSessionId, sessionSearchSchema } from "@/lib/api"
import { createFileRoute } from "@tanstack/react-router"

export const Route = createFileRoute("/sessions_/$sessionId")({
  // ?category=chat|gift|activity，不传是全部；非法值由 schema 降级成「全部」，不把访客挡在报错页外。
  // ?at=<Unix 毫秒>：打开即定位到这一刻；负数、小数、非数字由 schema 丢弃。
  validateSearch: sessionSearchSchema,
  // 数据回来之前（以及出错的页面）用这个标题；拿到场次后页面会换成「直播标题 · 主播名 · 万象台」
  head: () => ({ meta: [{ title: "直播归档 · 万象台" }] }),
  component: SessionRoute,
})

function SessionRoute() {
  const { sessionId } = Route.useParams()
  const { category, at } = Route.useSearch()
  const navigate = Route.useNavigate()
  const id = parseSessionId(sessionId)

  // 路径里不是合法的场次 ID：不用去问服务端，直接按找不到处理
  if (!id) return <SessionNotFound />

  return (
    <SessionDetailPage
      sessionId={id}
      category={toCategoryFilter(category)}
      at={at}
      onCategoryChange={(next) => {
        // 换了分类就是另一份列表，回到页面顶部从头看起。不指定 behavior：跟随页面上的滚动设置，
        // 开了「减弱动态效果」时就是瞬间跳转。
        window.scrollTo({ top: 0 })
        void navigate({
          search: (prev) => ({ ...prev, category: toSearchCategory(next) }),
          replace: true,
        })
      }}
    />
  )
}
