import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { BrandMark } from "./brand"
import { ChromeLink } from "./glass-link"
import { ThemeToggle } from "./theme-toggle"

export interface TopBarProps {
  /** 左侧内容，默认是站名。详情页放返回按钮。 */
  leading?: ReactNode
  /** 站内导航。 */
  nav?: ReactNode
  /** 页面自己的控件：搜索、日期、分段控件。 */
  controls?: ReactNode
  className?: string
}

/**
 * 通栏顶栏：贴在视口顶端、通幅铺开，底部一条细分割线。
 *
 * 不用浮动的玻璃药丸——那种形态把内容区往中间挤，左右留出大片空白；
 * 信息站要的是「屏幕有多宽就用多宽」。这里只有一层薄底（半透明 + 轻模糊），
 * 让下面滚动的内容不刺眼，同时不抢内容的宽度。
 */
export function TopBar({ leading, nav, controls, className }: TopBarProps) {
  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b border-separator bg-background/80 backdrop-blur-md",
        className,
      )}
    >
      <div className="mx-auto flex min-h-14 w-full max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-1.5 sm:px-5">
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          {leading ?? (
            <ChromeLink href="/" variant="bare" icon={<BrandMark className="size-5" />}>
              <span className="text-subhead font-semibold">万象台</span>
            </ChromeLink>
          )}
          {nav ? <span className="h-5 w-px bg-separator" aria-hidden="true" /> : null}
          {nav}
        </div>
        {/* 控件贴右：窄屏整行换下去，宽屏和导航同一行 */}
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
