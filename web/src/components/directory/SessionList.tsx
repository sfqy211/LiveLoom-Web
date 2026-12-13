import { MaterialCard } from "@/components/glass"
import { Info } from "lucide-react"
import { useMemo } from "react"
import { SESSION_LIST_LIMIT, type SessionSummary } from "@/lib/api"
import { SessionGroup } from "./SessionGroup"
import { groupSessionsByDay, isAtListLimit } from "./presenters"

export interface SessionListProps {
  sessions: SessionSummary[]
  /** 正在为新的筛选条件取数、列表里还是上一份：标记为忙碌，等新数据到了再解除。 */
  busy?: boolean
}

export function SessionList({ sessions, busy = false }: SessionListProps) {
  const groups = useMemo(() => groupSessionsByDay(sessions), [sessions])

  return (
    <MaterialCard as="div" className="overflow-hidden p-0" aria-busy={busy || undefined}>
      {isAtListLimit(sessions) ? (
        <p className="flex items-start gap-2 border-b border-separator px-5 py-3 text-footnote text-label-secondary">
          <Info className="mt-0.5 size-4 shrink-0 text-label-tertiary" aria-hidden="true" />
          <span>
            只显示最近 {SESSION_LIST_LIMIT} 场，请缩小范围。按主播或日期筛选之后，才能看到更早的场次。
          </span>
        </p>
      ) : null}
      {groups.map((group, index) => (
        <SessionGroup key={group.day} group={group} first={index === 0} />
      ))}
    </MaterialCard>
  )
}
