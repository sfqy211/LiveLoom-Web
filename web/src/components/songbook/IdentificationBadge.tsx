import { cn } from "@/lib/utils"
import { Ban, Check, CircleHelp, Clock, Minus, Sparkles, type LucideIcon } from "lucide-react"
import { IDENTIFICATION_STATUS_LABELS } from "@/components/session/song-copy"
import type { IdentificationStatus } from "@/lib/api"

/** 每种状态一个图标一种色调：文字说明状态，图标和色调只是辅助，不只靠颜色区分。 */
const TONES: Record<IdentificationStatus, { icon: LucideIcon; className: string }> = {
  // 识别中：还在排队
  pending: { icon: Clock, className: "bg-fill text-label-secondary" },
  // 自动识别是次要标记：不加底色，不抢视线
  auto: { icon: Sparkles, className: "text-label-secondary" },
  confirmed: { icon: Check, className: "bg-fill text-success" },
  // 待确认最需要被看见
  review: { icon: CircleHelp, className: "bg-fill font-medium text-warning" },
  none: { icon: Minus, className: "text-label-tertiary" },
  rejected: { icon: Ban, className: "text-label-tertiary" },
}

export interface IdentificationBadgeProps {
  status: IdentificationStatus
  className?: string
}

/** 「定歌名」的可信状态标记：识别中 / 自动识别 / 已确认 / 待确认 / 未识别 / 已驳回。 */
export function IdentificationBadge({ status, className }: IdentificationBadgeProps) {
  const { icon: Icon, className: tone } = TONES[status]
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-sm px-1.5 py-0.5 text-caption",
        tone,
        className,
      )}
    >
      <Icon className="size-3" aria-hidden="true" />
      {IDENTIFICATION_STATUS_LABELS[status]}
    </span>
  )
}
