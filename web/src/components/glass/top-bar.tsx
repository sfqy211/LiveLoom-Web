import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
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
  /**
   * 是否显示右侧的节点状态。默认关：它要读 TanStack Query 的上下文，
   * 由外壳（`__root`）显式打开，组件单独使用时不必背这个依赖。
   */
  status?: boolean
  className?: string
}

/**
 * 通栏顶栏：贴在视口顶端、通幅铺开，底部一条细分割线。
 *
 * 不用浮动的玻璃药丸——那种形态把内容区往中间挤，左右留出大片空白；
 * 信息站要的是「屏幕有多宽就用多宽」。这里只有一层薄底（半透明 + 轻模糊），
 * 让下面滚动的内容不刺眼，同时不抢内容的宽度。
 */
export function TopBar({ leading, nav, controls, status = false, className }: TopBarProps) {
  return (
    <header
      className={cn(
        // 更透：底 60% + 轻模糊，滚动时下面的内容隐约可见
        "sticky top-0 z-40 border-b border-separator bg-background/60 backdrop-blur-sm",
        className,
      )}
    >
      <div className="mx-auto grid min-h-14 w-full max-w-[1600px] grid-cols-[1fr_auto_1fr] items-center gap-2 px-3 py-1.5 sm:px-5">
        {/* 左：站名 */}
        <div className="flex min-w-0 items-center gap-2">
          {leading ?? (
            <ChromeLink href="/" variant="bare" icon={<BrandMark className="size-5" />}>
              <span className="text-subhead font-semibold">万象台</span>
            </ChromeLink>
          )}
        </div>
        {/* 中：导航居中 */}
        <div className="flex min-w-0 justify-center">{nav}</div>
        {/* 右：节点状态 + 页面控件 + 主题切换 */}
        <div className="flex min-w-0 items-center justify-end gap-3">
          {status ? <NodeStatus className="hidden sm:flex" /> : null}
          {controls}
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}
