import { useSiteStatus } from "@/lib/api"
import { cn } from "@/lib/utils"

/**
 * 顶栏右侧的节点状态。
 *
 * 一个圆点 + 一句话：绿点是「在线」，红点是「连不上」，灰点是「正在确认」。
 * 数字部分是最近一次请求的往返耗时——它比任何「健康检查通过」都更能说明
 * 此刻这条链路快不快。
 *
 * 轮询 30 秒一次；页面回到前台时立即确认一次（`refetchInterval` 之外的行为
 * 交给 TanStack Query 的默认 focus 刷新）。
 */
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

  const online = status.data?.online === true && !status.isError

  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-caption",
        online ? "text-label-secondary" : "text-danger",
        className,
      )}
      title={online ? "归档服务与数据库都可用" : "归档服务当前不可达"}
    >
      <span
        className={cn("size-1.5 rounded-full", online ? "bg-success" : "bg-danger")}
        aria-hidden="true"
      />
      {online ? (
        <span className="tabular-nums">
          节点在线
          {status.data ? `（${status.data.latency_ms}ms）` : ""}
        </span>
      ) : (
        "节点离线"
      )}
    </span>
  )
}
