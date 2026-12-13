import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>
  value: T
  onChange: (value: T) => void
  /** tablist 的可访问名称。 */
  "aria-label": string
  /** md 整体 44px 高，满足触控目标；sm 只有 36px，只用在空间很紧的地方。 */
  size?: "sm" | "md"
  className?: string
}

/**
 * 互斥的单选控件（分类切换）。
 *
 * 用 tablist 语义：一组 tab、一个 tabpanel（由页面内容承担）。方向键切换、Home/End 跳首尾，
 * 焦点始终停在选中的那一格上（roving tabindex）。
 * 滑块是单独一层，靠 --segmented-index 位移，切换时滑动而不是跳变。
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  className,
  "aria-label": ariaLabel,
}: SegmentedControlProps<T>) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )

  const select = (next: number) => {
    const option = options[next]
    if (option && option.value !== value) onChange(option.value)
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-size={size}
      className={cn("chrome-segmented", className)}
      style={
        {
          "--segmented-index": index,
          "--segmented-count": options.length,
        } as React.CSSProperties
      }
      onKeyDown={(event) => {
        const count = options.length
        if (count === 0) return
        let next: number | null = null
        if (event.key === "ArrowRight") next = (index + 1) % count
        else if (event.key === "ArrowLeft") next = (index - 1 + count) % count
        else if (event.key === "Home") next = 0
        else if (event.key === "End") next = count - 1
        if (next === null) return
        event.preventDefault()
        select(next)
        // 焦点跟着选中走；DOM 顺序就是选项顺序，直接按序号取
        const buttons = event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")
        buttons[next]?.focus()
      }}
    >
      <span className="chrome-segmented__thumb" aria-hidden="true" />
      {options.map((option, position) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          aria-selected={position === index}
          tabIndex={position === index ? 0 : -1}
          className="chrome-segmented__item"
          onClick={() => select(position)}
        >
          {option.icon ? <span className="chrome-button__icon">{option.icon}</span> : null}
          {option.label}
        </button>
      ))}
    </div>
  )
}
