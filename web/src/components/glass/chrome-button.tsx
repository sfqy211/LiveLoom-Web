import type { ButtonHTMLAttributes, ReactNode } from "react"
import { GlassLayer } from "./glass-layer"
import { cn } from "@/lib/utils"

export type ChromeSize = "sm" | "md" | "lg"
export type ChromeButtonVariant = "plain" | "filled" | "primary" | "bare" | "glass"

export interface ChromeButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** glass 用于独立操作。重复出现的列表按钮用 plain 或 filled。 */
  variant?: ChromeButtonVariant
  size?: ChromeSize
  /** 前置图标。只有图标时按钮变成正圆，可访问名称必须另外给。 */
  icon?: ReactNode
  children?: ReactNode
}

const VARIANT_CLASS: Record<ChromeButtonVariant, string> = {
  plain: "",
  glass: "chrome-button--glass",
  filled: "chrome-button--filled",
  primary: "chrome-button--primary",
  bare: "chrome-button--bare",
}

/**
 * 控制层按钮。栏内、卡片里、浮层里都用它。
 * 图标只认放进来的是不是 SVG——尺寸和配色由 CSS 的 .chrome-button__icon 统一管。
 */
export function ChromeButton({
  variant = "plain",
  size = "md",
  icon,
  className,
  children,
  type = "button",
  ...rest
}: ChromeButtonProps) {
  const iconOnly = icon != null && children == null

  return (
    <button
      type={type}
      data-size={size}
      data-icon-only={iconOnly ? "" : undefined}
      className={cn("chrome-button", VARIANT_CLASS[variant], className)}
      {...rest}
    >
      {variant === "glass" && <GlassLayer />}
      {icon != null && <span className="chrome-button__icon">{icon}</span>}
      {!iconOnly && children != null && <span>{children}</span>}
    </button>
  )
}
