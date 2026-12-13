import { useId } from "react"
import { formatDayLabel } from "@/lib/format"
import { cn } from "@/lib/utils"
import { SessionRow } from "./SessionRow"
import type { DayGroup } from "./presenters"

export interface SessionGroupProps {
  group: DayGroup
  /** 卡片里的第一组不需要上边线，顶部留白也略小。 */
  first?: boolean
}

/** 同一个开播日期下的场次。日期是这一组的 h2，接在页面标题之后。 */
export function SessionGroup({ group, first = false }: SessionGroupProps) {
  const headingId = useId()

  return (
    <section aria-labelledby={headingId} className={cn(!first && "mt-3 border-t border-separator")}>
      <div
        className={cn(
          "flex items-baseline justify-between gap-3 px-5 sm:px-6",
          first ? "pt-4" : "pt-5",
        )}
      >
        <h2 id={headingId} className="text-title-3 text-label">
          <time dateTime={group.day}>{formatDayLabel(group.day)}</time>
        </h2>
        <span className="text-footnote tabular-nums text-label-tertiary">
          {group.sessions.length} 场
        </span>
      </div>
      {/* Tailwind 的预置样式去掉了列表的项目符号，Safari 的读屏会因此不再把它当列表，显式声明回来 */}
      <ul role="list" className="flex flex-col gap-0.5 p-2">
        {group.sessions.map((session) => (
          <SessionRow key={session.session_id} session={session} />
        ))}
      </ul>
    </section>
  )
}
