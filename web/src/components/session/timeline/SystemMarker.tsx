import { formatArchiveTime } from "@danmaku-kit/ui/display"
import type { DanmakuMessage } from "@danmaku-kit/ui/types"
import { CirclePlay, CircleStop, OctagonAlert, type LucideIcon } from "lucide-react"
import type { ReactElement } from "react"
import { cn } from "@/lib/utils"

interface MarkerLook {
  icon: LucideIcon
  className: string
}

const LIVE: MarkerLook = { icon: CirclePlay, className: "text-success" }
const ENDED: MarkerLook = { icon: CircleStop, className: "text-label-secondary" }
const CUTOFF: MarkerLook = { icon: OctagonAlert, className: "text-warning" }

function lookFor(type: DanmakuMessage["type"]): MarkerLook {
  if (type === "live") return LIVE
  if (type === "liveCutoff") return CUTOFF
  return ENDED
}

function toIso(ms: number): string | undefined {
  const date = new Date(ms)
  // toISOString 对非法日期会抛错。
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

export interface SystemMarkerProps {
  event: DanmakuMessage
  /** 标记文案，例如「开播」。 */
  label: string
  /** 跟在文案后面的补充说明，没有就不占位置。 */
  detail?: string | null
}

/**
 * 场次边界（开播 / 下播 / 被切断）的居中标记行。
 *
 * 不用 kit 自带的系统行：它虽然已经能按时区显示时间，但仍不认识 liveCutoff，
 * 会把它画成一条没有昵称的普通消息；三种边界在归档里都需要明确的视觉标记。
 * 时间走 formatArchiveTime，固定北京时间，和全站一致。
 */
export function SystemMarker({ event, label, detail }: SystemMarkerProps): ReactElement {
  const look = lookFor(event.type)
  // 时间戳非法时退回纪元：Intl 遇到 NaN 会直接抛错，一条坏数据不该让整条时间线白屏。
  const ms = (Number.isFinite(event.timestamp) ? event.timestamp : 0) * 1000
  const iso = toIso(ms)
  const Icon = look.icon

  return (
    <p className="flex items-center justify-center gap-2 py-2 text-caption">
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", look.className)} />
      <span className={cn("ui-label", look.className)}>{label}</span>
      {detail ? <span className="text-label-secondary">{detail}</span> : null}
      <time dateTime={iso} className="tabular-nums text-label-secondary">
        {formatArchiveTime(ms)}
      </time>
    </p>
  )
}
