import { useSongbookStats } from "@/lib/api"
import { MaterialCard, Stat, StatGroup, StateView } from "@/components/glass"
import { cn } from "@/lib/utils"

/** 曲库与演唱识别的统计。曲库面板和复核面板各渲染一次，共用同一份缓存。 */
export function SongbookStatsBar() {
  const stats = useSongbookStats()
  if (stats.isPending) return <StateView state="loading" rows={2} />
  if (stats.isError || !stats.data) {
    return (
      <MaterialCard className="flex flex-wrap items-center gap-3 text-footnote text-label-secondary">
        <p role="alert">统计没能取回来。</p>
        <button type="button" className="text-tint hover:underline" onClick={() => void stats.refetch()}>
          重试
        </button>
      </MaterialCard>
    )
  }
  return (
    <MaterialCard aria-label="曲库与识别统计">
      <StatGroup>
        <Stat label="曲库歌曲" value={stats.data.library_count} hint={stats.data.disabled_count > 0 ? `已停用 ${stats.data.disabled_count}` : undefined} />
        <Stat
          label="待确认"
          value={stats.data.review_count}
          className={cn(stats.data.review_count > 0 && "[&_dd:first-child]:text-warning")}
        />
        <Stat label="识别中" value={stats.data.pending_count} />
        <Stat label="自动识别" value={stats.data.auto_count} />
        <Stat label="已确认" value={stats.data.confirmed_count} />
        <Stat label="未识别" value={stats.data.none_count} />
        <Stat label="已驳回" value={stats.data.rejected_count} />
      </StatGroup>
      <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-caption tabular-nums text-label-secondary">
        <span>曲库版本 v{stats.data.library_revision}</span>
        {stats.data.worker_enabled ? (
          <span className="flex items-center gap-1">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
            识别 worker 运行中
          </span>
        ) : (
          <span className="flex items-center gap-1 text-warning">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
            识别 worker 未启用：新上传的演唱不会被处理
          </span>
        )}
      </p>
    </MaterialCard>
  )
}
