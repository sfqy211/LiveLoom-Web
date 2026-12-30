import { Search, X } from "lucide-react"
import { useRef, useState, type KeyboardEvent } from "react"
import { GlassLayer } from "./glass-layer"
import { cn } from "@/lib/utils"

export interface SearchFieldProps {
  value: string
  onChange: (value: string) => void
  /** 输入框的可访问名称。 */
  "aria-label": string
  placeholder?: string
  /** 按回车时触发，带着那一刻的值。 */
  onSubmit?: (value: string) => void
  /** 输入框获得焦点。候选列表要在重新聚焦时展开。 */
  onFocus?: () => void
  /** 挂载后自动聚焦。浮层搜索框用：点开即能直接输入。 */
  autoFocus?: boolean
  /** 输入框失去焦点。候选列表要据此收起。 */
  onBlur?: () => void
  /**
   * `sm` 用于顶栏常驻紧凑搜索；`md` 是常规尺寸；`lg` 是大号尺寸。
   * 高度与字号由 CSS 的 `data-size` 决定，和按钮保持同一套刻度。
   */
  size?: "sm" | "md" | "lg"
  /** 是否显示「回车搜索」的键帽提示。只在搜索是一次明确动作时给。 */
  submitHint?: boolean
  /**
   * 有候选列表时传给输入框的 combobox 属性。由 [`SearchField`] 合并到 `<input>` 上，
   * 调用方不直接碰 DOM 属性。
   */
  combobox?: {
    /** 当前高亮的候选编号（从 0 开始），没有高亮时是 -1。 */
    activeIndex: number
    /** 候选列表元素的 id。 */
    listboxId: string
    /**
     * 键盘上下键、Esc 与回车：由候选列表决定怎么移动、怎么进入。
     * 返回 `true` 表示这一下已经处理（比如回车进了某位主播），
     * 输入框就不该再触发自己的提交。
     */
    onNavigate: (key: "ArrowDown" | "ArrowUp" | "Escape" | "Enter") => boolean
  }
  className?: string
}

/**
 * 搜索框。受控输入，每一击键都同步给调用方（防抖由调用方做），
 * 这样输入法组字和快速输入时都不会丢字。
 * 值非空时右侧出现清除按钮；有值这件事由输入框自己知道，不需要父组件再传一个开关。
 */
export function SearchField({
  value,
  onChange,
  onSubmit,
  onFocus,
  onBlur,
  autoFocus = false,
  className,
  placeholder = "搜索主播",
  size = "md",
  submitHint = false,
  combobox,
  "aria-label": ariaLabel,
}: SearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // 输入法组字期间不要触发外部查询：拼音还没上屏，搜出去的是半截字母
  const [composing, setComposing] = useState(false)

  const activeCombobox = combobox?.activeIndex ?? -1

  // 清除之后把焦点还给输入框，键盘用户不用再 Tab 回来
  const clear = () => {
    onChange("")
    inputRef.current?.focus()
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || composing) return
    const key = event.key
    if (combobox && (key === "ArrowDown" || key === "ArrowUp" || key === "Escape")) {
      // 上下键在候选里移动，不要把光标挪到输入框开头/结尾
      event.preventDefault()
      combobox.onNavigate(key)
      return
    }
    if (key === "Enter") {
      // 有候选时回车交给候选列表（进第一位，或者进当前高亮的那位）
      if (combobox && combobox.onNavigate("Enter")) return
      onSubmit?.(event.currentTarget.value)
    }
  }

  return (
    <div className={cn("chrome-input", className)} data-size={size}>
      <GlassLayer />
      <span className="chrome-input__icon">
        <Search aria-hidden="true" />
      </span>
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoFocus={autoFocus}
        onFocus={onFocus}
        onBlur={onBlur}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={ariaLabel}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        role={combobox ? "combobox" : undefined}
        aria-expanded={combobox ? activeCombobox >= 0 || undefined : undefined}
        aria-controls={combobox?.listboxId}
        aria-autocomplete={combobox ? "list" : undefined}
        aria-activedescendant={
          combobox && activeCombobox >= 0
            ? `${combobox.listboxId}-option-${activeCombobox}`
            : undefined
        }
      />
      {value ? (
        <button type="button" className="chrome-input__clear" aria-label="清除搜索" onClick={clear}>
          <X aria-hidden="true" />
        </button>
      ) : submitHint ? (
        // 键帽只是视觉提示，读屏听到的是输入框上的 enterKeyHint
        <kbd
          aria-hidden="true"
          className="mr-1 hidden shrink-0 rounded-md border border-separator px-1.5 py-0.5 font-mono text-caption text-label-tertiary sm:block"
        >
          ⏎
        </kbd>
      ) : null}
    </div>
  )
}
