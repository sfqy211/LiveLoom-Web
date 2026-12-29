import { cn } from "@/lib/utils"

export interface StatusBadgeProps {
  /** 后端的 ended：true 表示这场已经录完。 */
  ended: boolean
  className?: string
}

/** 场次状态：进行中 / 已结束。用色点加文字，不只靠颜色区分。 */
export function StatusBadge({ ended, className }: StatusBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full px-2",
        "text-caption font-medium",
        ended ? "bg-fill text-label-secondary" : "bg-tint/12 text-tint",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          ended ? "bg-label-tertiary" : "bg-tint-fill",
        )}
      />
      {ended ? "已结束" : "进行中"}
    </span>
  )
}
