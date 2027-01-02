import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Announcements } from "./announcements"
import { BrandMark } from "./brand"
import { ChromeLink } from "./glass-link"
import { NodeStatus } from "./node-status"
import { ThemeToggle } from "./theme-toggle"

export interface TopBarProps {
  /** 左侧内容，默认是站名。详情页放返回按钮。 */
  leading?: ReactNode
  /** 站内导航。 */
  nav?: ReactNode
  /** 页面自己的控件：搜索、日期、分段控件。 */
  controls?: ReactNode
  /** 贴在右侧主题切换旁的操作按钮（如管理台的退出登录）。 */
  actions?: ReactNode
  /**
   * 是否在默认品牌图标右下角显示节点状态圆点并显示公告入口。
   * 默认关：它要读 TanStack Query 的上下文，由外壳（`__root`）显式打开。
   */
  status?: boolean
  className?: string
}

/** 通栏以轻磨砂遮住滚过的正文，窄屏下将场次分类移到第二行。 */
export function TopBar({ leading, nav, controls, actions, status = false, className }: TopBarProps) {
  const hasNavAndControls = Boolean(nav && controls)

  return (
    <header className={cn("site-bar sticky top-0 z-40", className)}>
      <div
        className={cn(
          "site-bar__inner mx-auto grid min-h-14 w-full max-w-[1440px] items-center gap-2 px-4 py-2 sm:px-6",
          hasNavAndControls
            ? "grid-cols-[auto_1fr_auto] md:grid-cols-[auto_auto_minmax(0,1fr)_auto]"
            : nav
              ? "grid-cols-[1fr_auto_1fr]"
              : "grid-cols-[1fr_auto]",
        )}
      >
        {/* 左：站名 */}
        <div
          className={cn(
            "flex min-w-0 items-center gap-2",
            hasNavAndControls && "col-start-1 row-start-1",
          )}
        >
          {leading ?? (
            <ChromeLink
              href="/"
              variant="bare"
              icon={
                status ? (
                  <span className="relative inline-flex size-full items-center justify-center">
                    <BrandMark className="size-full text-tint" />
                    <NodeStatus variant="dot" className="absolute -bottom-0.5 -right-0.5" />
                  </span>
                ) : (
                  <BrandMark className="size-6 text-tint" />
                )
              }
            >
              <span className="text-body font-semibold">万象台</span>
            </ChromeLink>
          )}
        </div>
        {nav && (
          <div
            className={cn(
              "flex min-w-0 justify-center",
              hasNavAndControls && "col-start-2 row-start-1 md:ml-1 md:justify-start",
            )}
          >
            {nav}
          </div>
        )}
        {hasNavAndControls && (
          <div className="col-span-full row-start-2 flex min-w-0 items-center justify-center md:col-span-1 md:col-start-3 md:row-start-1 md:justify-end">
            <div className="w-full md:max-w-xs lg:max-w-sm">{controls}</div>
          </div>
        )}
        <div
          className={cn(
            "flex min-w-0 items-center justify-end gap-1.5 sm:gap-3",
            hasNavAndControls && "col-start-3 row-start-1 md:col-start-4",
          )}
        >
          <div className="flex shrink-0 items-center gap-1.5">
            {actions}
            {status && <Announcements />}
            <ThemeToggle />
          </div>
        </div>
        {!nav && controls && (
          <div className="site-bar__controls flex min-w-0 items-center justify-center gap-2">{controls}</div>
        )}
      </div>
    </header>
  )
}
