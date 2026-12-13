import { MaterialCard } from "@/components/glass"
import type { ApiError, RoomChange } from "@/lib/api"
import { useId, type ReactElement } from "react"
import { InlineError } from "./InlineError"
import { describeRoomAreas } from "./session-format"

export interface RoomChangesCardProps {
  changes: RoomChange[] | undefined
  isPending: boolean
  error: ApiError | null
  onRetry: () => void
}

/**
 * 标题与分区的变更记录。B 站不下发这类变更的时间，所以只能按先后顺序列出，不带时刻。
 * 绝大多数场次一次都没改过：没有记录时整张卡片不渲染，不为一张几乎总是空的卡片占位。
 */
export function RoomChangesCard({ changes, isPending, error, onRetry }: RoomChangesCardProps): ReactElement | null {
  const headingId = useId()

  // 加载中也不占位：结果多半是「没有变更」，先占一块再收回去反而让页面跳
  if (isPending) return null
  if (error) {
    return (
      <MaterialCard aria-labelledby={headingId}>
        <h2 id={headingId} className="eyebrow mb-4">
          标题与分区变更
        </h2>
        <InlineError message={`变更记录没能加载（${error.message}）。`} onRetry={onRetry} />
      </MaterialCard>
    )
  }

  if (!changes || changes.length === 0) return null

  return (
    <MaterialCard aria-labelledby={headingId}>
      <h2 id={headingId} className="eyebrow mb-4">
        标题与分区变更
      </h2>
      <ol className="flex flex-col gap-3">
        {changes.map((change) => (
          <li key={change.seq} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="w-10 shrink-0 text-caption tabular-nums text-label-tertiary">#{change.seq}</span>
            <span className="min-w-0 flex-1 basis-64 break-words text-body text-label">{change.title || "（空标题）"}</span>
            <span className="text-footnote text-label-secondary">{describeRoomAreas(change)}</span>
          </li>
        ))}
      </ol>
      <p className="mt-4 text-footnote text-label-tertiary">B 站不下发变更发生的时间，这里只按先后顺序列出。</p>
    </MaterialCard>
  )
}
