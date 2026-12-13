import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { BrandMark } from "./brand"
import { ChromeLink } from "./glass-link"
import { ThemeToggle } from "./theme-toggle"

export interface TopBarProps {
  /** 左侧内容，默认是站名。详情页放返回按钮。 */
  leading?: ReactNode
  /** 页面自己的控件：搜索、日期、分段控件。桌面在同一行，窄屏换到第二行。 */
  controls?: ReactNode
  className?: string
}

/**
 * 浮在内容之上的顶栏，是页面的控制层。由每个页面自己渲染，
 * 站名（或返回按钮）在左，主题切换在右，页面控件占据中间。
 *
 * 用 sticky 而不是 fixed：页面是原生滚动，顶栏跟着视口停在顶部，
 * 宽度仍然受页面内边距约束，宽屏下不会铺满整条。
 */
export function TopBar({ leading, controls, className }: TopBarProps) {
  return (
    <header className={cn("sticky top-3 z-40 px-3 sm:top-5 sm:px-6", className)}>
      <div className="chrome-surface chrome-surface--bar mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-2 gap-y-2 rounded-[28px] p-1.5 pl-2.5">
        <div className="order-1 flex min-w-0 shrink-0 items-center">
          {leading ?? (
            <ChromeLink href="/" variant="bare" icon={<BrandMark className="size-5" />}>
              万象台
            </ChromeLink>
          )}
        </div>
        {/* 窄屏时控件整行换到第二行，所以排在最后；桌面回到中间 */}
        {controls ? (
          <div className="order-3 flex min-w-0 flex-1 basis-full items-center justify-end gap-2 sm:order-2 sm:basis-0">
            {controls}
          </div>
        ) : null}
        <div className="order-2 ml-auto shrink-0 sm:order-3">
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
