import { Link, useRouterState } from "@tanstack/react-router"
import { cn } from "@/lib/utils"

export interface SiteNavItem {
  /** 站内路径。只列固定入口，详情页不在这里出现。 */
  href: "/" | "/streamers"
  label: string
}

export interface SiteNavProps {
  items: readonly SiteNavItem[]
  className?: string
}

/**
 * 顶栏里的站内导航。当前页用路由状态判断，不靠父组件传值——
 * 这样导航条放在外壳里也能对得上任何页面。
 *
 * 渲染成真链接；选中态只加亮文字和一层淡填充，不再叠第二层玻璃。
 */
export function SiteNav({ items, className }: SiteNavProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })

  return (
    <nav aria-label="主导航" className={cn("flex items-center gap-0.5", className)}>
      {items.map((item) => {
        const active = pathname === item.href
        return (
          <Link
            key={item.href}
            to={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              // 圆角矩形 + 小一号，和站内的卡片、输入框同一套形状语言（不用胶囊）
              "chrome-button chrome-button--bare !h-8 !rounded-md !px-2.5 !text-footnote",
              active && "!bg-row-active font-semibold !text-label",
              !active && "!text-label-secondary",
            )}
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}
