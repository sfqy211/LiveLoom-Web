import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"

/** Radix Select 禁止空字符串作为 SelectItem 的 value，用哨兵值在内部双向映射。 */
const EMPTY_SENTINEL = "__LIVELOOM_EMPTY__"

export interface SelectOption<T extends string = string> {
  value: T
  label: string
  disabled?: boolean
}

export interface ChromeSelectProps<T extends string = string> {
  value: T
  onValueChange: (value: T) => void
  options: ReadonlyArray<SelectOption<T>>
  placeholder?: string
  disabled?: boolean
  size?: "sm" | "default"
  className?: string
  "aria-label"?: string
  id?: string
}

function encode(value: string): string {
  return value === "" ? EMPTY_SENTINEL : value
}

function decode(value: string): string {
  return value === EMPTY_SENTINEL ? "" : value
}

/**
 * 统一的自定义下拉选择框（基于 Radix UI Select）。
 * 替代原生 `<select>`，自动支持键盘导航、深浅色主题与空值选项。
 */
export function ChromeSelect<T extends string = string>({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  size = "default",
  className,
  "aria-label": ariaLabel,
  id,
}: ChromeSelectProps<T>) {
  return (
    <Select
      value={encode(value)}
      onValueChange={(next) => onValueChange(decode(next) as T)}
      disabled={disabled}
    >
      <SelectTrigger
        id={id}
        size={size}
        aria-label={ariaLabel}
        className={cn(
          "chrome-select rounded-md border-separator bg-card/85 text-label shadow-none hover:bg-row-hover",
          size === "sm" ? "h-8 min-h-8 px-2.5 text-footnote" : "h-9 min-h-9 px-3 text-subhead",
          className,
        )}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent position="popper" align="start" className="rounded-md border border-separator">
        {options.map((option) => (
          <SelectItem
            key={encode(option.value)}
            value={encode(option.value)}
            disabled={option.disabled}
            className="rounded-sm text-subhead"
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
