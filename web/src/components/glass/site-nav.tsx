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
 * 顶栏里的站内导航。
 *
 * 一整条浅色轨道，选中项浮一块滑块；切换页面时滑块平移过去，
 * 而不是整块高亮跳变——连续的两个入口之间，「滑过去」比「闪一下」更容易跟上。
 * 仍然是真链接：修饰键点击、中键点击照常在新标签页打开。
 */
export function SiteNav({ items, className }: SiteNavProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => pathname === item.href),
  )

  return (
    <nav
      aria-label="主导航"
      className={cn("relative flex items-center gap-0.5 rounded-lg bg-fill/60 p-0.5", className)}
    >
      {/* 滑块：宽度按选项数均分，靠 transform 平移到当前项 */}
      <span
        aria-hidden="true"
        className="absolute inset-y-0.5 left-0.5 rounded-md bg-card shadow-sm transition-transform duration-200 ease-out"
        style={{
          width: `calc((100% - 4px) / ${items.length})`,
          transform: `translateX(calc(100% * ${activeIndex}))`,
        }}
      />
      {items.map((item) => {
        const active = pathname === item.href
        return (
          <Link
            key={item.href}
            to={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative z-10 inline-flex h-7 items-center rounded-md px-3 text-footnote transition-colors",
              active ? "font-semibold text-label" : "text-label-secondary hover:text-label",
            )}
          >
            {item.label}
          </Link>
        )
      })}
    </nav>
  )
}
