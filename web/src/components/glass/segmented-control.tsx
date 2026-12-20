import type { ReactNode } from "react"
import { GlassLayer } from "./glass-layer"
import { cn } from "@/lib/utils"

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  icon?: ReactNode
}

export interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>
  /** 精确日期生效时，时间范围组可以没有选中项。 */
  value: T | undefined
  mode?: "tabs" | "buttons"
  onChange: (value: T) => void
  /** 控件组的可访问名称。 */
  "aria-label": string
  /** md 整体 44px 高，满足触控目标；sm 只有 36px，只用在空间很紧的地方。 */
  size?: "sm" | "md"
  className?: string
}

/**
 * 互斥的单选控件（分类切换）。
 *
 * 分类用 tablist，方向键切换、Home/End 跳首尾，焦点跟随选中项。
 * 时间范围使用一组独立的按压按钮，保留原生 Tab 顺序。
 * 滑块是单独一层，靠 --segmented-index 位移，切换时滑动而不是跳变。
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = "md",
  mode = "tabs",
  className,
  "aria-label": ariaLabel,
}: SegmentedControlProps<T>) {
  const tabs = mode === "tabs"
  const match = options.findIndex((option) => option.value === value)
  const index = tabs ? Math.max(0, match) : match

  const select = (next: number) => {
    const option = options[next]
    // 范围按钮再次点击当前值也会清除日期、重置页码，并把默认范围写入 URL。
    if (option && (!tabs || option.value !== value)) onChange(option.value)
  }

  return (
    <div
      role={tabs ? "tablist" : "group"}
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
        if (!tabs) return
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
      <GlassLayer />
      {index >= 0 && <span className="chrome-segmented__thumb" aria-hidden="true" />}
      {options.map((option, position) => (
        <button
          key={option.value}
          type="button"
          role={tabs ? "tab" : undefined}
          aria-selected={tabs ? position === index : undefined}
          aria-pressed={tabs ? undefined : position === index}
          tabIndex={tabs ? (position === index ? 0 : -1) : undefined}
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
