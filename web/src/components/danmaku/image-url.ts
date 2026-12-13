/**
 * 归档站的图片地址策略。kit 只产出「逻辑地址」，它最终落到哪个 URL 由这里统一决定。
 * 纯函数，不碰 DOM，方便单独测试。
 */

/** 财富等级图标只做到了这一级，超出的等级没有对应文件。 */
export const MAX_WEALTH_LEVEL = 80

const WEALTH_LEVEL_SCHEME = "wealth-level://"
const WEALTH_LEVEL = /^\d{1,3}$/

/**
 * 把 kit 交给图片组件的地址解析成浏览器能直接加载的 URL。
 *
 * - `wealth-level://<等级>` 是 kit 的虚拟地址，映射到本站自带的等级图标；
 *   等级不是 1–80 的整数时返回空串，由图片组件决定不渲染，免得打出 404。
 *   这类地址一律不原样放行——浏览器不认识这个协议，放过去只会得到一张破图。
 * - B 站下发的表情地址常是 http。页面走 https 时它属于混合内容（Chrome 会静默改写，
 *   Firefox / Safari 只告警），所以在这里统一升到 https。
 *
 * 返回空串表示「这张图不要显示」。
 */
export function resolveArchiveImageUrl(url: string): string {
  if (url.startsWith(WEALTH_LEVEL_SCHEME)) {
    const level = WEALTH_LEVEL.exec(url.slice(WEALTH_LEVEL_SCHEME.length))
    if (!level) return ""
    const value = Number(level[0])
    if (value < 1 || value > MAX_WEALTH_LEVEL) return ""
    return `${import.meta.env.BASE_URL}wealth-level/${value}.webp`
  }
  if (url.startsWith("//")) return `https:${url}`
  return url.replace(/^http:\/\//i, "https://")
}
