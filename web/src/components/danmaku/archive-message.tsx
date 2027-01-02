import {
  DanmakuMessageItem,
  type DanmakuImageProps,
  type DanmakuMessage,
  type DanmakuMessageAppearance,
} from "@danmaku-kit/ui"
import { ARCHIVE_TIME_ZONE } from "@danmaku-kit/ui/display"
import { useCallback, useEffect, useState, type CSSProperties, type ReactElement } from "react"
import { openExternalUrl, type OpenUrlHandler } from "./external-url"
import { defaultArchiveFontSize } from "./font-size"
import { loadArchiveImage, peekArchiveImage } from "./image-cache"
import { resolveArchiveImageUrl } from "./image-url"
import { cn } from "@/lib/utils"

/** 已经知道取不到图的地址：不再发请求，也不再渲染 <img>。 */
const FAILED = new Set<string>()

/** 表情统一缩放到消息字号的 1.25 倍，避免 B 站原始像素尺寸把行高撑开。 */
const EMOTE_HEIGHT_EM = 1.25

function isEmoteImage(className?: string): boolean {
  if (!className) return false
  return className.split(/\s+/).some((cls) => cls === "danmaku-inline-emot" || cls === "danmaku-big-emoticon-image")
}

function normalizeEmoteStyle(
  className: string | undefined,
  style: CSSProperties | undefined,
  isPlaceholder: boolean,
): CSSProperties | undefined {
  if (!isEmoteImage(className)) return style
  const rawWidth = style?.width
  const rawHeight = style?.height
  const ratio =
    typeof rawWidth === "number" && rawWidth > 0 && typeof rawHeight === "number" && rawHeight > 0
      ? rawWidth / rawHeight
      : 1
  return {
    ...style,
    height: `${EMOTE_HEIGHT_EM}em`,
    width: isPlaceholder ? `${+(EMOTE_HEIGHT_EM * ratio).toFixed(3)}em` : "auto",
  }
}

/**
 * kit 渲染图片时传入 src / alt / className / style（表情还有 title），外加一个 persistent。
 * persistent 是桌面端的本地缓存标记，网页端没有对应值，剥掉即可——透传给 <img> 会被 React 当成未知属性告警。
 *
 * 图先走内存缓存：虚拟列表卸载再挂载时同一张图不会重复下载。
 * referrerPolicy 必须落在 <img> 上（blob 地址本身不需要，但缓存未命中时直接渲染原地址的那一帧需要）。
 */
function ArchiveImage({ persistent, alt, src, style, ...props }: DanmakuImageProps) {
  // 只是为了把它从展开给 <img> 的属性里摘出去，本层用不到它的值。
  void persistent

  // 缓存命中时同步拿到地址，首帧就画出来，不会先空一下再替换
  const [resolved, setResolved] = useState<string | null>(() => (src ? (peekArchiveImage(src) ?? null) : null))

  useEffect(() => {
    if (!src || resolved) return
    if (FAILED.has(src)) return
    let alive = true
    void Promise.resolve(loadArchiveImage(src)).then((address) => {
      if (!alive) return
      if (address) setResolved(address)
      else FAILED.add(src)
    })
    return () => {
      alive = false
    }
  }, [src, resolved])

  // 空地址直接不渲染：src="" 会让浏览器画出破图标，越界的财富等级应该安静地留空
  if (!src) return null

  // 还没取到：占住同样的位置但不发请求，避免行高抖动
  if (!resolved) {
    return (
      <span
        {...props}
        style={normalizeEmoteStyle(props.className, style, true)}
        className={cn(props.className, "inline-block")}
        aria-hidden="true"
      />
    )
  }

  return (
    <img
      {...props}
      style={normalizeEmoteStyle(props.className, style, false)}
      src={resolved}
      alt={alt ?? ""}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
    />
  )
}

/**
 * 归档是给人读的，kit 默认的「禁止选择」是为悬浮弹幕窗拖拽准备的，这里放开，正文可以选中复制。
 * 明暗不传 theme：kit 缺省时跟随祖先上的 .dark，而 lib/theme.ts 切换的正是 <html> 的这个类，
 * 所以主题一改弹幕配色立刻跟着变，不需要经过 React。
 * 暗色的文字层级在 index.css 的弹幕变量段里桥接（--danmaku-*-dark），这里只管选择行为。
 */
const MESSAGE_FRAME = "[&_.danmaku-message]:select-text"

/**
 * 气泡是给深色弹幕窗设计的半透明渐变底。本站默认浅色模式，深色气泡会把正文吞掉，
 * 而 kit 不判断对比度；归档以读得清为先，所以不画气泡（表情、勋章、金额胶囊等不受影响）。
 */
const APPEARANCE = { hideBubbleColor: true } satisfies DanmakuMessageAppearance

export interface ArchiveMessageProps {
  event: DanmakuMessage
  /** 像素值，kit 的接口所限。缺省跟随 `--text-subhead`。 */
  fontSize?: number
  /** 接管外链跳转；同样只会收到 https 地址。缺省在新标签页打开且不带 referrer。 */
  onOpenUrl?: OpenUrlHandler
  /** 点击发言者昵称时按昵称筛选。 */
  onAuthor?: (author: string) => void
  /** 加在最外层容器上。kit 自己不接受 className。 */
  className?: string
}

/** 归档里的一条事件。网页端的图片、外链、主题、选择策略都收在这里，调用方只管传事件。 */
export function ArchiveMessage({ event, fontSize, onOpenUrl, onAuthor, className }: ArchiveMessageProps): ReactElement {
  // kit 的条目是 memo 的：图片组件、地址解析、外观都取模块级常量，回调也保持稳定，
  // 这样滚动时没有变化的行不会重渲染。
  const handleOpenUrl = useCallback((url: string) => openExternalUrl(url, onOpenUrl), [onOpenUrl])
  const author = event.username.trim()
  const canFilter = Boolean(onAuthor && author)
  return (
    <div
      className={cn(
        MESSAGE_FRAME,
        canFilter && "[&_.danmaku-username]:cursor-pointer [&_.danmaku-username:hover]:underline [&_.danmaku-username]:underline-offset-2",
        className,
      )}
      onClick={canFilter ? e => {
        // kit 将昵称和正文渲染在同一条消息中，只响应昵称上的单击，保留拖选复制。
        if (!(e.target instanceof Element) || !e.target.closest(".danmaku-username")) return
        if (window.getSelection()?.isCollapsed === false) return
        onAuthor?.(author)
      } : undefined}
    >
      <DanmakuMessageItem
        item={event}
        fontSize={fontSize ?? defaultArchiveFontSize()}
        imageComponent={ArchiveImage}
        resolveImageUrl={resolveArchiveImageUrl}
        onOpenUrl={handleOpenUrl}
        appearance={APPEARANCE}
        // 显式写出来：右键菜单里的时间要和全站的北京时间一致，不依赖库的默认值
        timeZone={ARCHIVE_TIME_ZONE}
      />
    </div>
  )
}
