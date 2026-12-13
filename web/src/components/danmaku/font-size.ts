/**
 * kit 的字号接口只收像素值，而本站的字号是 rem 制的 token。这里把 token 换算成
 * 当前根字号下的像素值再交给 kit，用户调大浏览器默认字号时弹幕跟着一起变大。
 */

/** 读不到 token 时的兜底：`--text-subhead` = 0.9375rem × 16px。只在测试环境（jsdom 不计算样式）出现。 */
const SUBHEAD_FALLBACK_PX = 15

let cache: { token: string; value: number } | null = null

/**
 * 读取 `:root` 上的字号 token 并换算成像素。读不到（没有 CSS 环境、token 不存在）时返回兜底值。
 * 结果按 token 缓存：虚拟列表滚动时每行都会调用，不能每行都去读一次计算样式。
 */
export function resolveFontSizePx(token: string, fallbackPx: number): number {
  if (cache?.token === token) return cache.value
  let value = fallbackPx
  if (typeof window !== "undefined") {
    const root = window.getComputedStyle(document.documentElement)
    const tokenValue = /^([\d.]+)rem$/.exec(root.getPropertyValue(token).trim())
    const rootPx = Number.parseFloat(root.fontSize)
    if (tokenValue && Number.isFinite(rootPx)) value = Number(tokenValue[1]) * rootPx
  }
  cache = { token, value }
  return value
}

/** 时间线里弹幕正文的默认字号，对应设计阶梯里的 `--text-subhead`。 */
export function defaultArchiveFontSize(): number {
  return resolveFontSizePx("--text-subhead", SUBHEAD_FALLBACK_PX)
}
