import { DirectoryPage } from "@/components/directory"
import { createFileRoute } from "@tanstack/react-router"
import { useCallback } from "react"
import { directorySearchSchema, type DirectorySearch } from "@/lib/api"

/**
 * 路由只做接线：读 URL 上的筛选条件、把页面的操作写回 URL。
 * 页面组件不反过来 import 这个文件，免得两边循环引用。
 */
function DirectoryRoute() {
  // URL 是外人可以随手改的：坏掉的条件在校验时被丢弃，页面回到无筛选，而不是报错
  const filters = Route.useSearch()
  const navigate = Route.useNavigate()

  // 回调都写成不依赖当前筛选值的形态（用函数式更新去合并），页面里的防抖才不会被重渲染打断
  const onKeywordCommit = useCallback(
    (keyword: string | undefined) => {
      // 边打字边筛选是「就地收窄」，替换当前历史记录，免得后退时要一格格退出关键词
      void navigate({
        to: "/",
        search: (prev) => ({ ...prev, streamer: keyword }),
        replace: true,
      })
    },
    [navigate],
  )

  const onDateChange = useCallback(
    (day: string | undefined) => {
      // 选日期是一个明确的步骤，后退应该能回到选之前
      void navigate({ to: "/", search: (prev) => ({ ...prev, date: day }) })
    },
    [navigate],
  )

  const onClear = useCallback(() => {
    void navigate({ to: "/", search: {} })
  }, [navigate])

  return (
    <DirectoryPage
      filters={filters}
      onKeywordCommit={onKeywordCommit}
      onDateChange={onDateChange}
      onClear={onClear}
    />
  )
}

export const Route = createFileRoute("/")({
  validateSearch: (search): DirectorySearch => directorySearchSchema.parse(search),
  head: () => ({ meta: [{ title: "直播归档 · 万象台" }] }),
  component: DirectoryRoute,
})
