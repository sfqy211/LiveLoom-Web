import { useVirtualizer, useWindowVirtualizer } from "@tanstack/react-virtual"
import { useLayoutEffect, useState, type RefObject } from "react"

interface TimelineOptions {
  count: number
  estimateSize: (index: number) => number
  getItemKey: (index: number) => string | number
  overscan: number
  initialRect: { width: number; height: number }
  initialOffset?: number
  anchorTo?: "start" | "end"
}

type DivRef = RefObject<HTMLDivElement | null>

// 主播页的右栏有自己的滚动容器，独立场次页以窗口为视口。
// scrollMargin 是列表在文档里的起点，scrollPaddingStart 是吸顶栏遮住的高度。
export function useTimelineVirtualizer(options: TimelineOptions, listRef: DivRef, panelRef?: DivRef) {
  const [layout, setLayout] = useState<{ scrollMargin: number; scrollPaddingStart: number }>()
  const hasRows = options.count > 0
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list || panelRef) return
    const main = list.closest("main")
    const sync = () => {
      const bar = main?.querySelector(".site-bar")
      const track = main?.querySelector(".session-track")
      const scrollMargin = list.getBoundingClientRect().top + window.scrollY
      const scrollPaddingStart = Math.max(
        bar?.getBoundingClientRect().height ?? 0,
        track ? (parseFloat(getComputedStyle(track).top) || 0) + track.getBoundingClientRect().height : 0,
      )
      setLayout(old => old?.scrollMargin === scrollMargin && old.scrollPaddingStart === scrollPaddingStart
        ? old : { scrollMargin, scrollPaddingStart })
    }
    sync()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(sync)
    for (let node = list.parentElement; node; node = node.parentElement) observer.observe(node)
    const track = main?.querySelector(".session-track")
    if (track) observer.observe(track)
    return () => observer.disconnect()
  }, [listRef, panelRef, hasRows])

  const { initialOffset, ...common } = options
  const page = useWindowVirtualizer<HTMLElement>({ ...common, ...layout, enabled: !panelRef })
  const panel = useVirtualizer<HTMLDivElement, HTMLElement>({
    ...common, initialOffset, enabled: Boolean(panelRef), getScrollElement: () => panelRef?.current ?? null,
  })
  const list = panelRef ? panel : page
  const items = list.getVirtualItems()
  const top = (list.scrollOffset ?? 0) + list.options.scrollPaddingStart
  const firstVisible = list.getVirtualItemForOffset(top + 1)?.index
  return { list, items, firstVisible, ready: Boolean(panelRef || layout) }
}
