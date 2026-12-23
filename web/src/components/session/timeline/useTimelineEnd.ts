import { useEffect, useEffectEvent, useRef, type RefObject } from "react"
import type { DanmakuMessage } from "@danmaku-kit/ui/types"

export const SENTINEL_MARGIN_PX = 800

interface EndOptions {
  events: DanmakuMessage[]
  enabled: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  loadMoreError: boolean
  onEndReached?: () => void
  panelRef?: RefObject<HTMLDivElement | null>
}

export function useTimelineEnd({
  events, enabled, hasNextPage, isFetchingNextPage, loadMoreError, onEndReached, panelRef,
}: EndOptions) {
  const sentinelRef = useRef<HTMLDivElement>(null)
  const inViewRef = useRef(false)
  const lastRequestedRef = useRef<DanmakuMessage[] | null>(null)

  const requestNextPage = useEffectEvent(() => {
    if (!inViewRef.current) return
    if (!hasNextPage || isFetchingNextPage || loadMoreError) return
    // 同一批事件只请求一次：哨兵一直在视口里时观察器不会再次回调，靠下面的副作用在新数据到达后重新判断；
    // 而请求失败后事件数组不变，没有这道闸就会无限重试。
    const alreadyRequested = lastRequestedRef.current === events
    lastRequestedRef.current = events
    if (!alreadyRequested) onEndReached?.()
  })

  // 事件或加载状态变化后重新判断：新的一页接上来之后哨兵可能还在视口里。
  // requestNextPage 是 effect event，总是读到最新的 props，不进依赖数组。
  useEffect(() => {
    requestNextPage()
  }, [events, isFetchingNextPage, hasNextPage, loadMoreError])

  // 观察器只在相交状态变化时回调，所以要把「此刻是否在视口里」记下来，供上面的副作用读取。
  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!enabled || !sentinel || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        inViewRef.current = entries.some((entry) => entry.isIntersecting)
        requestNextPage()
      },
      { root: panelRef?.current ?? null, rootMargin: `0px 0px ${SENTINEL_MARGIN_PX}px 0px` },
    )
    observer.observe(sentinel)
    return () => {
      observer.disconnect()
      inViewRef.current = false
    }
  }, [enabled, panelRef])

  return sentinelRef
}
