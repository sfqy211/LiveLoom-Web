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
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-fill px-2.5",
        "text-footnote font-medium text-label-secondary",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          ended ? "bg-label-tertiary" : "bg-success",
        )}
      />
      {ended ? "已结束" : "进行中"}
    </span>
  )
}
