import { StatusBadge } from "@/components/glass"
import type { SessionSummary } from "@/lib/api"
import { formatCount, formatDay } from "@/lib/format"
import { useLayoutEffect, useRef } from "react"
import { sessionTitle } from "./session-summary"

interface SessionCardProps {
  session: SessionSummary
  selected: boolean
  onSelect: () => void
}

export function SessionCard({ session, selected, onSelect }: SessionCardProps) {
  const title = sessionTitle(session)
  const row = useRef<HTMLLIElement>(null)

  // 恢复链接或切换场次时只滚动场次列表，避免带动整页。
  useLayoutEffect(() => {
    const item = row.current
    const list = item?.parentElement
    if (!selected || !item || !list) return
    const box = item.getBoundingClientRect()
    const viewport = list.getBoundingClientRect()
    if (box.left < viewport.left || box.right > viewport.right) list.scrollLeft += box.left - viewport.left
    if (box.top < viewport.top) list.scrollTop += box.top - viewport.top
    if (box.bottom > viewport.bottom) list.scrollTop += box.bottom - viewport.bottom
  }, [selected])

  return (
    <li ref={row} className="w-52 shrink-0 snap-start lg:w-full">
      <button
        type="button"
        aria-pressed={selected}
        title={title}
        onClick={onSelect}
        className="group flex h-full w-full cursor-pointer flex-col gap-1 rounded-md border-l-2 border-transparent px-2.5 py-2 text-left transition-colors hover:bg-row-hover aria-pressed:border-tint aria-pressed:bg-row-active focus-visible:outline-tint"
      >
        <span className="flex items-center justify-between gap-2">
          <span className="min-w-0 flex-1 truncate text-footnote font-medium text-label-secondary transition-colors group-hover:text-label group-aria-pressed:font-semibold group-aria-pressed:text-label">
            {title}
          </span>
          {!session.ended && <StatusBadge ended={false} />}
        </span>
        <span className="flex items-center justify-between gap-2 text-caption tabular-nums text-label-tertiary">
          <span className="whitespace-nowrap">{formatDay(session.live_start_ms)}</span>
          <span className="truncate">{formatCount(session.event_count)} 条</span>
        </span>
      </button>
    </li>
  )
}
