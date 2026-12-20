import { useSiteStatus } from "@/lib/api"
import { cn } from "@/lib/utils"

/** 每 30 秒测一次浏览器到 API 的 HTTP 往返耗时。 */
export function NodeStatus({ className }: { className?: string }) {
  const status = useSiteStatus()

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
