import { useSyncExternalStore } from "react"

export type Theme = "light" | "dark"

/** index.html 里的内联脚本在首帧前读的就是这个键，两边必须一致。 */
export const THEME_STORAGE_KEY = "liveloom-theme"

const THEME_EVENT = "liveloom-theme-change"

function read(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}

export function getStoredTheme(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY)
    return value === "light" || value === "dark" ? value : null
  } catch {
    return null
  }
}

/**
 * 写入 <html> 的 class 与 data-theme、保存选择并通知订阅者。
 * 玻璃组件库读取 data-theme；两个标记要一起改，否则玻璃和页面会分裂成两种主题。
 */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.classList.toggle("dark", theme === "dark")
  root.setAttribute("data-theme", theme)
  root.style.colorScheme = theme
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    /* 隐私模式下存不下来：本次会话内仍然生效 */
  }
  cached = theme
  window.dispatchEvent(new Event(THEME_EVENT))
}

export function toggleTheme(): void {
  applyTheme(read() === "dark" ? "light" : "dark")
}

let cached: Theme | null = null

function getSnapshot(): Theme {
  if (cached === null) cached = read()
  return cached
}

function subscribe(onChange: () => void): () => void {
  const sync = () => {
    cached = read()
    onChange()
  }
  // 用户没有手动选过主题时，跟随系统设置的变化；此时不设 data-theme，组件库也会跟着系统走。
  const media = window.matchMedia("(prefers-color-scheme: dark)")
  const onSystemChange = () => {
    if (getStoredTheme()) return
    document.documentElement.classList.toggle("dark", media.matches)
    document.documentElement.style.colorScheme = media.matches ? "dark" : "light"
    sync()
  }
  window.addEventListener(THEME_EVENT, sync)
  media.addEventListener("change", onSystemChange)
  return () => {
    window.removeEventListener(THEME_EVENT, sync)
    media.removeEventListener("change", onSystemChange)
  }
}

/** 当前生效的主题（已应用在 <html> 上），随切换和系统设置实时更新。 */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getSnapshot, () => "light")
}
