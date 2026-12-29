import { ArchiveMessage, type OpenUrlHandler } from "@/components/danmaku"
import type { DanmakuMessage } from "@danmaku-kit/ui/types"
import type { VirtualItem } from "@tanstack/react-virtual"
import { SENTINEL_MARGIN_PX, useTimelineEnd } from "./useTimelineEnd"
import { useTimelineVirtualizer } from "./useTimelineVirtualizer"
import { formatTime } from "@/lib/format"
import { LoaderCircle, UserRoundSearch } from "lucide-react"
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import { buildTimelineRows, systemMarkerDetail, systemMarkerLabel, type TimelineRow } from "./rows"
import { SystemMarker } from "./SystemMarker"
import { InlineError } from "../InlineError"

/** 行高的初值。只影响第一次测量前的占位，真实高度由 measureElement 量出来。
 *  数值按真实渲染统计：单行弹幕 32px，带表情或长文本的行 59px，整体均值约 36px。
 *  估小了会让总高度偏短、底部能滚出一段空白；估大了则相反。取均值最稳。 */
const ESTIMATED_EVENT_ROW_PX = 36
const ESTIMATED_DAY_ROW_PX = 36
/** 视口外多渲染的行数：够覆盖一次快速滚动，又不至于让节点太多。 */
const OVERSCAN_ROWS = 10

export interface EventTimelineProps {
  contained?: boolean
  showTimestamp?: boolean
  atMs?: number
  onReadingTime?: (time: number) => void
  onStartReached?: () => void
  onAuthor?: (author: string) => void
  events: DanmakuMessage[]
  /** 哨兵进入视口时请求下一页。 */
  onEndReached?: () => void
  isFetchingNextPage?: boolean
  hasNextPage?: boolean
  /** 下一页加载失败时显示在列表末尾，带上重试入口。 */
  loadMoreError?: { message: string; onRetry: () => void } | null
  onOpenUrl?: OpenUrlHandler
  className?: string
  /** 读屏软件对这条时间线的称呼。 */
  ariaLabel?: string
}

interface RowGroup {
  key: string
  label: string | null
  /** 这一天的标题行在不在渲染范围里。 */
  hasHeading: boolean
  items: VirtualItem[]
}

/**
 * 把渲染范围内的行按日期分组。
 *
 * feed 的子元素只能是 article 或 group，而日期行是标题，所以每天的行包在一个 group 里，
 * 标题是这个 group 的第一个孩子。渲染范围的起点落在某一天中间时标题行还没渲染，
 * 就往前找到它所属的日期来给 group 命名；滚回去标题行进来时 key 相同，group 不会重建。
 */
function groupRows(items: VirtualItem[], rows: TimelineRow[]): RowGroup[] {
  const groups: RowGroup[] = []
  let current: RowGroup | null = null

  for (const item of items) {
    const row = rows[item.index]
    if (!row) continue
    if (row.kind === "day") {
      current = { key: row.key, label: row.label, hasHeading: true, items: [] }
      groups.push(current)
    } else if (!current) {
      let day: Extract<TimelineRow, { kind: "day" }> | undefined
      for (let index = item.index - 1; index >= 0; index -= 1) {
        const candidate = rows[index]
        if (candidate.kind === "day") {
          day = candidate
          break
        }
      }
      current = { key: day?.key ?? "day:unknown", label: day?.label ?? null, hasHeading: false, items: [] }
      groups.push(current)
    }
    current.items.push(item)
  }

  return groups
}

/** 每个事件在全部事件里的序号（从 1 开始），日期行为 0。供 aria-posinset 使用。 */
function ordinalOfEvents(rows: TimelineRow[]): number[] {
  let ordinal = 0
  return rows.map((row) => (row.kind === "event" ? ++ordinal : 0))
}

function initialViewport(): { width: number; height: number } {
  return typeof window === "undefined"
    ? { width: 0, height: 0 }
    : { width: window.innerWidth, height: window.innerHeight }
}

/**
 * 事件时间线。独立阅读区使用容器虚拟滚动，其余情况跟随窗口。
 *
 * - 行的真实高度由 measureElement 测量；列表到文档顶部的距离作为 scrollMargin 交给虚拟器，
 *   列表位置变化（上方内容变高、窗口变窄）时重新测量。
 * - 触底加载：列表末尾的哨兵进入视口（提前 800px）时调用 onEndReached。没有下一页、正在加载、
 *   或上一页加载失败时不触发；同一批事件只请求一次。
 * - events 为空时什么都不渲染，空态由页面负责。
 */
export function EventTimeline({
  contained = false,
  showTimestamp = contained,
  atMs,
  onReadingTime,
  onStartReached,
  onAuthor,
  events,
  onEndReached,
  isFetchingNextPage = false,
  hasNextPage = false,
  loadMoreError = null,
  onOpenUrl,
  className,
  ariaLabel = "事件时间线",
}: EventTimelineProps): ReactElement | null {
  const rows = useMemo(() => buildTimelineRows(events), [events])
  const ordinals = useMemo(() => ordinalOfEvents(rows), [rows])
  const eventTotal = rows.length > 0 ? ordinals[rows.length - 1] : 0
  const hasRows = rows.length > 0
  const [initialRect] = useState(initialViewport)

  const listRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const target = useMemo(() => {
    if (atMs === undefined || !rows.length) return -1
    const index = rows.findIndex((row) => row.kind === "event" && row.event.timestamp * 1000 >= atMs)
    return index < 0 ? rows.length - 1 : index
  }, [atMs, rows])
  const { list: rowVirtualizer, items: visibleItems, firstVisible, ready } = useTimelineVirtualizer({
    count: rows.length,
    estimateSize: index => rows[index]?.kind === "day" ? ESTIMATED_DAY_ROW_PX : ESTIMATED_EVENT_ROW_PX,
    overscan: OVERSCAN_ROWS,
    getItemKey: index => rows[index]?.key ?? index,
    initialRect,
    initialOffset: Math.max(0, target) * ESTIMATED_EVENT_ROW_PX,
    anchorTo: atMs === undefined ? "start" : "end",
  }, listRef, contained ? scrollRef : undefined)

  // 定位时只滚动一次；向上补页后按稳定的行键保持当前阅读位置。
  const aligned = useRef(false)
  const lastTop = useRef(0)
  const firstKey = useRef(rows[1]?.key)
  useLayoutEffect(() => {
    if (!ready || target < 0) return
    const previous = firstKey.current
    firstKey.current = rows[1]?.key
    if (aligned.current) {
      // 拉到最顶端时，虚拟器锚定的是日期标题。同一天的上文插入后标题仍在第 0 行，
      // 此时改用原来的第一条消息作为锚点，避免一次触顶就跳过刚加载的整页。
      if (previous !== firstKey.current && (rowVirtualizer.scrollOffset ?? 0) < rowVirtualizer.options.scrollMargin + ESTIMATED_DAY_ROW_PX) {
        const index = rows.findIndex((row) => row.key === previous)
        if (index > 1) rowVirtualizer.scrollToIndex(index, { align: "start" })
      }
      return
    }
    const frame = requestAnimationFrame(() => {
      aligned.current = true
      rowVirtualizer.scrollToIndex(target, { align: "start" })
    })
    return () => cancelAnimationFrame(frame)
  }, [ready, target, rowVirtualizer, rows])

  function checkStart(top: number) {
    if (aligned.current && top < lastTop.current && top < SENTINEL_MARGIN_PX) onStartReached?.()
    lastTop.current = top
  }
  const handleScroll = useEffectEvent(() => checkStart(window.scrollY - rowVirtualizer.options.scrollMargin))
  useEffect(() => {
    if (contained || atMs === undefined) return
    window.addEventListener("scroll", handleScroll, { passive: true })
    return () => window.removeEventListener("scroll", handleScroll)
  }, [contained, atMs, rowVirtualizer])

  const sentinelRef = useTimelineEnd({
    events, enabled: hasRows, hasNextPage, isFetchingNextPage, onEndReached,
    loadMoreError: Boolean(loadMoreError), panelRef: contained ? scrollRef : undefined,
  })

  const first = firstVisible === undefined ? undefined : rows[firstVisible]
  const leadingEvent = first?.kind === "day" ? rows[(firstVisible ?? 0) + 1] : first
  const readingMs = leadingEvent?.kind === "event" ? leadingEvent.event.timestamp * 1000 : undefined
  const reportTime = useEffectEvent((time: number) => onReadingTime?.(time))
  useEffect(() => {
    if (readingMs !== undefined && (atMs === undefined || aligned.current)) reportTime(readingMs)
  }, [readingMs, atMs])

  if (!hasRows) return null

  const renderRow = (item: VirtualItem): ReactNode => {
    const row = rows[item.index]
    if (!row) return null
    if (row.kind === "day") {
      return (
        <h3 key={item.key} data-index={item.index} ref={rowVirtualizer.measureElement} className="flow-root py-2">
          <span className="flex items-center gap-3 text-caption text-label-secondary">
            <span aria-hidden="true" className="h-px flex-1 bg-separator" />
            <span className="ui-label">{row.label}</span>
            <span aria-hidden="true" className="h-px flex-1 bg-separator" />
          </span>
        </h3>
      )
    }
    const marker = systemMarkerLabel(row.event.type)
    const author = row.event.username.trim()
    return (
      <div
        key={item.key}
        data-index={item.index}
        ref={rowVirtualizer.measureElement}
        role="article"
        aria-posinset={ordinals[item.index]}
        // 还有下一页没加载时总数未知，按 ARIA 的约定写 -1。
        aria-setsize={hasNextPage ? -1 : eventTotal}
        className={target === item.index ? "flow-root rounded-md bg-tint/[0.08] ring-1 ring-inset ring-tint/25" : marker ? "flow-root" : "flow-root border-b border-separator/45"}
      >
        {marker ? (
          <SystemMarker event={row.event} label={marker} detail={systemMarkerDetail(row.event)} />
        ) : (
          <div className={showTimestamp ? "group/message flex items-start gap-2 rounded-md px-1 transition-colors hover:bg-row-hover" : "rounded-md transition-colors hover:bg-row-hover"}>
            {showTimestamp && (
              <time className="shrink-0 pt-1.5 text-caption tabular-nums text-label-tertiary">
                {formatTime(row.event.timestamp * 1000, true)}
              </time>
            )}
            <ArchiveMessage event={row.event} onAuthor={onAuthor} onOpenUrl={onOpenUrl} className="min-w-0 flex-1" />
            {showTimestamp && onAuthor && author && (
              <button
                type="button"
                className="shrink-0 cursor-pointer rounded-md p-1.5 text-label-secondary hover:bg-fill hover:text-tint [@media(hover:hover)]:opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100"
                aria-label={`只看 ${author} 的记录`}
                title="按昵称筛选"
                onClick={() => onAuthor(author)}
              >
                <UserRoundSearch className="size-4" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  const groups = groupRows(visibleItems, rows)
  const height = rowVirtualizer.getTotalSize()
  // 场尾不足一屏时，在列表内部预留刚好能把定位行滚到顶部的空间。
  const targetStart = contained && target >= 0 ? rowVirtualizer.measurementsCache[target]?.start : undefined
  const endHeight = targetStart !== undefined && !hasNextPage ? `calc(100% - ${height - targetStart}px)` : undefined

  return (
    <div
      ref={scrollRef}
      className={className}
      onScroll={contained ? event => checkStart(event.currentTarget.scrollTop) : undefined}
    >
      <div
        ref={listRef}
        role="feed"
        aria-label={ariaLabel}
        aria-busy={isFetchingNextPage ? true : undefined}
        className="relative"
        style={{ height }}
      >
        {groups.map((group) => (
          <div
            key={group.key}
            role="group"
            // 标题行渲染了就由它报出日期，不重复；没渲染（视口落在这一天中间）才给 group 命名。
            aria-label={group.hasHeading ? undefined : (group.label ?? undefined)}
            className="absolute top-0 left-0 w-full"
            style={{ transform: `translateY(${group.items[0].start - rowVirtualizer.options.scrollMargin}px)` }}
          >
            {group.items.map(renderRow)}
          </div>
        ))}
      </div>
      {/* 播报区放在 feed 外避免被 aria-busy 压住。独立滚动时父容器需定位，防止 sr-only 撑高整页。 */}
      <p role="status" className="sr-only">
        {isFetchingNextPage ? "正在加载更多记录" : ""}
      </p>
      <div className="px-2 py-3 text-footnote" style={{ minHeight: endHeight }}>
        {loadMoreError ? (
          <InlineError
            message={<>后面的记录没能加载（{loadMoreError.message}）。</>}
            onRetry={loadMoreError.onRetry}
          />
        ) : isFetchingNextPage ? (
          <div aria-hidden="true" className="flex min-h-11 items-center justify-center gap-2 text-label-secondary">
            <LoaderCircle className="size-4 animate-spin" />
            <span>正在加载更多</span>
          </div>
        ) : hasNextPage ? null : (
          <p className="flex min-h-11 items-center justify-center text-label-secondary">已经到最后了</p>
        )}
      </div>
      <div ref={sentinelRef} aria-hidden="true" />
    </div>
  )
}
