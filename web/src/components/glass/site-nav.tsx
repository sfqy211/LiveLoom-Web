import { Link, useRouterState } from "@tanstack/react-router"
import { GlassLayer } from "./glass-layer"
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

/** 主导航保留原生链接行为，主播详情与主播名录共用同一选中项。 */
export function SiteNav({ items, className }: SiteNavProps) {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const section = pathname.startsWith("/streamers/") || pathname.startsWith("/sessions/") ? "/streamers" : pathname
  const activeIndex = Math.max(
    0,
    items.findIndex((item) => section === item.href),
  )

  return (
    <nav aria-label="主导航" className={cn("chrome-nav", className)}>
      <GlassLayer />
      <span
        aria-hidden="true"
        className="chrome-nav__thumb"
        style={{
          width: `calc((100% - 6px) / ${items.length})`,
          transform: `translateX(calc(100% * ${activeIndex}))`,
        }}
      />
      {items.map((item) => {
        const active = section === item.href
        return (
          <Link
            key={item.href}
            to={item.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative z-10 inline-flex h-8 items-center justify-center rounded-md px-3 text-footnote transition-colors sm:px-5",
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
