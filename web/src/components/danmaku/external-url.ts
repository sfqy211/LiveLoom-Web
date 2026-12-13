/**
 * 归档站里唯一的外链出口。弹幕昵称、用户主页这些地址来自归档数据，不完全可信，
 * 所以不管是谁触发跳转，都先在这里过一遍协议。
 */

export type OpenUrlHandler = (url: string) => void

/**
 * 用 URL 解析器而不是字符串前缀来判断协议：` javascript:…`、`java\nscript:…` 这类
 * 写法会被浏览器规范化后执行，前缀判断挡不住，而解析出来的 protocol 不会骗人。
 */
export function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === "https:"
  } catch {
    return false
  }
}

/**
 * 打开外链。只放行 https；调用方传入的处理器同样受这道闸约束，免得别处绕开。
 * 默认在新标签页打开，并且不带 opener 和 referrer——归档是公开站点，
 * 不该把来访路径泄露给第三方。
 */
export function openExternalUrl(url: string, onOpenUrl?: OpenUrlHandler): void {
  if (!isHttpsUrl(url)) return
  if (onOpenUrl) {
    onOpenUrl(url)
    return
  }
  window.open(url, "_blank", "noopener,noreferrer")
}
