import { useEffect, useState } from "react"

/** 延迟跟随一个值：输入停顿 `delayMs` 之后才更新，清空时立刻更新。给筛选框的防抖用。 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  const empty = typeof value === "string" && value.trim() === ""
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), empty ? 0 : delayMs)
    return () => window.clearTimeout(timer)
  }, [value, empty, delayMs])
  return debounced
}
