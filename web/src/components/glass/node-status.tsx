import { useSiteStatus } from "@/lib/api"
import { cn } from "@/lib/utils"

export interface NodeStatusProps {
  /** `full` 展示圆点 + 文案与延迟；`dot` 仅展示状态圆点（用于品牌图标右下角）。 */
  variant?: "full" | "dot"
  className?: string
}

/** 每 30 秒测一次浏览器到 API 的 HTTP 往返耗时。 */
export function NodeStatus({ variant = "full", className }: NodeStatusProps) {
  const status = useSiteStatus()

  if (variant === "dot") {
    const state = status.isPending ? "pending" : status.isSuccess ? "online" : "offline"
    const title = status.isPending
      ? "正在确认节点状态"
      : status.isSuccess
        ? `节点在线（${status.data}ms）`
        : "节点离线"
    return (
      <span
        data-node-status={state}
        aria-hidden="true"
        title={title}
        className={cn(
          "size-2 shrink-0 rounded-full ring-[1.5px] ring-background",
          state === "online" ? "bg-success" : state === "offline" ? "bg-danger" : "bg-label-disabled",
          className,
        )}
      />
    )
  }

  if (status.isPending) {
    return (
      <span
        className={cn("flex items-center gap-1.5 text-caption text-label-tertiary", className)}
        aria-label="正在确认节点状态"
      >
        <span className="size-1.5 rounded-full bg-label-disabled" aria-hidden="true" />
        确认中
      </span>
    )
  }

  const online = status.isSuccess

  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-caption",
        online ? "text-label-secondary" : "text-danger",
        className,
      )}
      title={online ? "浏览器到归档服务的 HTTP 往返耗时" : "归档服务当前不可达"}
    >
      <span
        className={cn("size-1.5 rounded-full", online ? "bg-success" : "bg-danger")}
        aria-hidden="true"
      />
      {online ? (
        <span className="tabular-nums">
          节点在线（{status.data}ms）
        </span>
      ) : (
        "节点离线"
      )}
    </span>
  )
}
