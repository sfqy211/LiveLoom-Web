import { useRouter } from "@tanstack/react-router"
import type { MouseEvent, ReactNode } from "react"
import { cn } from "@/lib/utils"
import type { ChromeButtonVariant, ChromeSize } from "./chrome-button"

export interface ChromeLinkProps {
  /** 站内路径。按住修饰键点击、中键点击时按普通链接处理（新标签页打开）。 */
  href: string
  /** 可访问名称。只有图标时必填。 */
  "aria-label"?: string
  icon?: ReactNode
  size?: ChromeSize
  /** `bare` 用在已经是玻璃的栏里：平时只有文字，悬停才浮出填充。 */
  variant?: Extract<ChromeButtonVariant, "plain" | "bare">
  className?: string
  children?: ReactNode
  /** 普通点击被拦截后的去向，默认由路由做站内跳转；返回按钮用它改走浏览器历史。 */
  navigate?: () => void
}

const VARIANT_CLASS = {
  plain: "",
  bare: "chrome-button--bare",
} as const

function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented
  )
}

/**
 * 站内导航按钮。渲染成真链接（修饰键点击、中键点击仍走浏览器默认行为），
 * 普通点击交给路由做客户端跳转。
 */
export function ChromeLink({
  href,
  icon,
  size = "md",
  variant = "plain",
  className,
  children,
  navigate,
  "aria-label": ariaLabel,
}: ChromeLinkProps) {
  const router = useRouter()
  const iconOnly = icon != null && children == null

  return (
    <a
      href={href}
      data-size={size}
      data-icon-only={iconOnly ? "" : undefined}
      className={cn("chrome-button", VARIANT_CLASS[variant], className)}
      aria-label={ariaLabel}
      onClick={(event) => {
        if (!isPlainClick(event)) return
        event.preventDefault()
        if (navigate) navigate()
        else router.navigate({ href })
      }}
    >
      {icon != null && <span className="chrome-button__icon">{icon}</span>}
      {!iconOnly && children != null && <span>{children}</span>}
    </a>
  )
}
