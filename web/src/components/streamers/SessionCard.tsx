import { StatusBadge } from "@/components/glass"
import type { SessionSummary } from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatTime } from "@/lib/format"
import { useLayoutEffect, useRef, useState } from "react"
import { sessionTitle } from "./session-summary"

interface SessionCardProps {
  session: SessionSummary
  selected: boolean
  onSelect: () => void
}

export function SessionCard({ session, selected, onSelect }: SessionCardProps) {
  const [coverFailed, setCoverFailed] = useState(false)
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
    <li ref={row} className="w-64 shrink-0 snap-start lg:w-full">
      <button
        type="button"
        aria-pressed={selected}
        title={title}
        onClick={onSelect}
        className="flex h-full w-full cursor-pointer items-center gap-2.5 rounded-l-[2px] rounded-r-lg border-l-2 border-transparent px-2.5 py-2 text-left transition-colors hover:bg-row-hover aria-pressed:border-tint aria-pressed:bg-row-active focus-visible:outline-tint"
      >
        {session.cover_url && !coverFailed && (
          <img
            src={session.cover_url}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setCoverFailed(true)}
            className="aspect-video w-16 shrink-0 rounded-md object-cover xl:w-20"
          />
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-center justify-between gap-1 text-caption tabular-nums text-label-secondary">
            <span>{formatDayLabel(formatDay(session.live_start_ms))} {formatTime(session.live_start_ms, false)}</span>
            <StatusBadge ended={session.ended} />
          </span>
          <span className="truncate text-subhead font-semibold text-label">{title}</span>
          <span className="truncate text-caption tabular-nums text-label-secondary">
            {formatCount(session.event_count)} 条事件
            {session.watched !== null && ` · 观看 ${formatCount(session.watched)}`}
          </span>
        </span>
      </button>
    </li>
  )
}
