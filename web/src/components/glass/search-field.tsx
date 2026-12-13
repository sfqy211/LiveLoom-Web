import { Search, X } from "lucide-react"
import { useRef, useState } from "react"
import { cn } from "@/lib/utils"

export interface SearchFieldProps {
  value: string
  onChange: (value: string) => void
  /** 输入框的可访问名称。 */
  "aria-label": string
  placeholder?: string
  /** 按回车时触发，带着那一刻的值。 */
  onSubmit?: (value: string) => void
  className?: string
}

/**
 * 顶栏里的搜索框。受控输入，每一击键都同步给调用方（防抖由调用方做），
 * 这样输入法组字和快速输入时都不会丢字。
 * 值非空时右侧出现清除按钮；有值这件事由输入框自己知道，不需要父组件再传一个开关。
 */
export function SearchField({
  value,
  onChange,
  onSubmit,
  className,
  placeholder = "搜索主播",
  "aria-label": ariaLabel,
}: SearchFieldProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  // 输入法组字期间不要触发外部查询：拼音还没上屏，搜出去的是半截字母
  const [composing, setComposing] = useState(false)

  // 清除之后把焦点还给输入框，键盘用户不用再 Tab 回来
  const clear = () => {
    onChange("")
    inputRef.current?.focus()
  }

  return (
    <div className={cn("chrome-input", className)}>
      <span className="chrome-input__icon">
        <Search aria-hidden="true" />
      </span>
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !composing) onSubmit?.(event.currentTarget.value)
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
      />
      {value ? (
        <button type="button" className="chrome-input__clear" aria-label="清除搜索" onClick={clear}>
          <X aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}
