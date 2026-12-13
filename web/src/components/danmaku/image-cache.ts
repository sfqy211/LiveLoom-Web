/**
 * 归档图片的内存缓存。
 *
 * 虚拟列表会把离开视口的行卸载掉，滚回来时 `<img>` 重新挂载。浏览器虽然有 HTTP 缓存，
 * 但每次仍要发一次条件请求（304 也有往返）；来回滚动时同一批头像、勋章、等级图标会被反复索要，
 * 网络面板里能看到几百次。这里把已经取到的图片留在内存里，同一个 URL 全程只发一次请求。
 *
 * 表情和财富等级图标是「少数几张被反复用」：一场直播通常只用几十个表情，
 * 等级图标一共 80 张。它们值得长期留着。
 * 头像正相反——一场几百条弹幕可能有上百个不同的人，每个只出现一两次，
 * 全留下来会把真正复用的表情挤出去，所以单独给一个小配额，很快就会轮换掉。
 */

/** 表情、等级图标这类高复用图片的配额。 */
const MAX_SHARED_ENTRIES = 192
/** 头像的配额。一屏能同时看到的头像顶多几十个，200 足够覆盖来回滚动的一小段。 */
const MAX_AVATAR_ENTRIES = 200
/** 头像的地址特征：B 站把头像放在 /bfs/face/ 下。 */
const AVATAR_PATH = "/bfs/face/"

/** 两张表分开算配额，头像再热也挤不掉表情。 */
const sharedImages = new Map<string, string>()
const avatarImages = new Map<string, string>()
const pending = new Map<string, Promise<string | null>>()

function isAvatar(url: string): boolean {
  return url.includes(AVATAR_PATH)
}

function tableFor(url: string): Map<string, string> {
  return isAvatar(url) ? avatarImages : sharedImages
}

function remember(url: string, objectUrl: string): string {
  const table = tableFor(url)
  table.set(url, objectUrl)
  const limit = isAvatar(url) ? MAX_AVATAR_ENTRIES : MAX_SHARED_ENTRIES
  if (table.size > limit) {
    const oldest = table.keys().next().value
    if (oldest !== undefined) {
      const stale = table.get(oldest)
      table.delete(oldest)
      // 释放 blob；正在显示它的 <img> 仍能画完当前帧
      if (stale?.startsWith("blob:")) URL.revokeObjectURL(stale)
    }
  }
  return objectUrl
}

/**
 * 取一张图的可用地址。已经缓存过就同步返回，否则发一次请求。
 * 失败时返回 null，调用方按「没有这张图」处理，不要把原地址再放出去重试。
 */
export function loadArchiveImage(url: string): Promise<string | null> | string {
  const cached = tableFor(url).get(url)
  if (cached) return cached

  const inFlight = pending.get(url)
  if (inFlight) return inFlight

  const task = (async () => {
    try {
      // credentials 与 referrer 都要显式关掉：B 站 CDN 有防盗链，
      // fetch 默认会把当前页面当作 referrer 发过去，直接 403。
      // 之前用 <img referrerPolicy="no-referrer"> 能过，换成 fetch 后必须手动补上。
      const response = await fetch(url, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        mode: "cors",
      })
      if (!response.ok) return null
      const blob = await response.blob()
      return remember(url, URL.createObjectURL(blob))
    } catch {
      return null
    } finally {
      pending.delete(url)
    }
  })()

  pending.set(url, task)
  return task
}

/** 同步查缓存，用来在首次渲染时直接给出地址，避免先渲染空再替换造成的闪动。 */
export function peekArchiveImage(url: string): string | undefined {
  return tableFor(url).get(url)
}

/** 测试用：清空缓存并释放所有 blob。 */
export function clearArchiveImageCache(): void {
  for (const table of [sharedImages, avatarImages]) {
    for (const objectUrl of table.values()) {
      if (objectUrl.startsWith("blob:")) URL.revokeObjectURL(objectUrl)
    }
    table.clear()
  }
  pending.clear()
}
