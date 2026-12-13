import { Link, createFileRoute } from "@tanstack/react-router"
import { StateView } from "@/components/glass"
import { lazy, Suspense } from "react"

// 组件总览只给开发用。生产构建里这个条件是常量 false，整页不会被打进包。
const Showcase = import.meta.env.DEV
  ? lazy(() => import("@/components/glass/showcase"))
  : null

function ShowcasePage() {
  if (!Showcase) {
    return (
      <div className="px-4 py-24">
        <StateView
          state="empty"
          headingLevel={1}
          title="找不到这个页面"
          description="组件总览只在开发服务器里存在。"
          action={
            <Link to="/" className="text-tint">
              回到归档
            </Link>
          }
        />
      </div>
    )
  }

  return (
    <Suspense fallback={null}>
      <Showcase />
    </Suspense>
  )
}

export const Route = createFileRoute("/showcase")({
  head: () => ({ meta: [{ title: "组件总览 · 万象台" }] }),
  component: ShowcasePage,
})
