import { MaterialCard, StatusBadge } from "@/components/glass"
import type { StreamerSummary } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { Link } from "@tanstack/react-router"
import { UserRound } from "lucide-react"
import { Classification } from "./Classification"
import { describeClassification } from "./classification-copy"
import { lastTitle, streamerMetrics, streamerName } from "./presenters"

export interface StreamerRowProps {
  streamer: StreamerSummary
}

/**
 * 名录里的一位主播。整行是指向他的详情页的链接：名录本身只回答「有哪些人」，
 * 具体看了哪几场、什么时候看过，都在详情页里。
 *
 * 归属由管理员在 `/admin` 里维护，公开站只读。
 */
export function StreamerRow({ streamer }: StreamerRowProps) {
  return (
    <li>
      <Link
        to="/streamers/$uid"
        params={{ uid: streamer.streamer_uid }}
        className="flex items-start gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-row-hover active:bg-row-active sm:px-4"
      >
        <span className="mt-0.5 grid size-11 shrink-0 place-items-center rounded-2xl bg-fill text-label-secondary">
          <UserRound className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-x-2 text-body font-semibold text-label">
            <span className="truncate">{streamerName(streamer)}</span>
            {streamer.live ? <StatusBadge ended={false} /> : null}
          </h3>
          <p className="mt-0.5 line-clamp-1 text-footnote text-label-secondary">{lastTitle(streamer)}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-2">
            {/* 肉眼看短标签，读屏听完整的「所属…，分区…」 */}
            <Classification org={streamer.org} division={streamer.division} aria-hidden="true" />
            <span className="sr-only">{describeClassification(streamer.org, streamer.division)}</span>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-footnote tabular-nums text-label-tertiary">
            {streamerMetrics(streamer).map((metric, index) => (
              <span key={metric} className="flex items-center gap-x-2">
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{metric}</span>
              </span>
            ))}
          </p>
        </div>
        <div className="hidden shrink-0 text-right text-caption tabular-nums text-label-tertiary sm:block">
          <p>UID {streamer.streamer_uid}</p>
          <p>房间 {streamer.room_id}</p>
        </div>
      </Link>
    </li>
  )
}

export interface StreamerListProps {
  streamers: StreamerSummary[]
  /** 正在为新的搜索词取数、列表里还是上一份：标记为忙碌。 */
  busy?: boolean
}

export function StreamerList({ streamers, busy = false }: StreamerListProps) {
  return (
    <MaterialCard as="div" className="overflow-hidden p-0" aria-busy={busy || undefined}>
      <ul role="list" className="flex flex-col gap-0.5 p-2">
        {streamers.map((streamer) => (
          <StreamerRow key={streamer.streamer_uid} streamer={streamer} />
        ))}
      </ul>
    </MaterialCard>
  )
}

/** 名录底部的一行小字：总人数与排序口径。 */
export function StreamerSummaryLine({ count, limited }: { count: number; limited: boolean }) {
  return (
    <p className="mt-3 text-footnote tabular-nums text-label-tertiary">
      {limited
        ? "只列出最近开播的 500 位，用搜索缩小范围才能看到更早的。"
        : `共 ${formatCount(count)} 位主播，最近开播的在前。`}
    </p>
  )
}
