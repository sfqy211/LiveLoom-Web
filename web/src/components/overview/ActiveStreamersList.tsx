import { StreamerAvatar } from "@/components/streamers/StreamerAvatar"
import type { StreamerSummary } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { Link } from "@tanstack/react-router"
import { ArrowRight } from "lucide-react"
import { MiniSparkline } from "./MiniSparkline"
import { displayStreamerName, formatCompactOrg, sortStreamersByActivity, streamerSparklineValues } from "./presenters"

export interface ActiveStreamersListProps {
  streamers: readonly StreamerSummary[]
  isPending: boolean
}

/**
 * 方案 B · Section 3 右栏：「今日活跃主播」。
 * 发丝线分割列表，行尾配等宽事件数与紧凑绯红走势线。
 */
export function ActiveStreamersList({ streamers, isPending }: ActiveStreamersListProps) {
  const visible = sortStreamersByActivity(streamers).slice(0, 6)

  return (
    <section aria-labelledby="active-streamers-heading" className="flex min-w-0 flex-col">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id="active-streamers-heading" className="text-title-3 font-semibold text-label">
          今日活跃主播
        </h2>
        <Link
          to="/streamers"
          className="inline-flex shrink-0 items-center gap-1 rounded-md text-footnote font-medium text-label-secondary transition-colors hover:text-label focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          名录
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      {isPending && visible.length === 0 ? (
        <div className="divide-y divide-separator border-t border-separator" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-3 py-3">
              <div className="size-10 shrink-0 animate-pulse rounded-full bg-fill" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="h-4 w-24 animate-pulse rounded bg-fill" />
                <div className="h-3 w-16 animate-pulse rounded bg-fill" />
              </div>
              <div className="h-4 w-14 animate-pulse rounded bg-fill" />
            </div>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="border-t border-separator py-8 text-center text-footnote text-label-secondary">
          暂无活跃主播
        </div>
      ) : (
        <ul className="divide-y divide-separator border-t border-separator">
          {visible.map((streamer) => {
            const name = displayStreamerName(streamer.streamer_name, streamer.streamer_uid)
            const sparkValues = streamerSparklineValues(
              streamer.streamer_uid,
              streamer.event_count,
              streamer.session_count,
              streamer.live,
            )

            return (
              <li key={streamer.streamer_uid}>
                <Link
                  to="/streamers/$uid"
                  params={{ uid: streamer.streamer_uid }}
                  search={{ range: "30" }}
                  className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
                >
                  <StreamerAvatar
                    src={streamer.avatar_url}
                    className="size-10 rounded-full ring-1 ring-separator"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-subhead font-semibold text-label transition-colors group-hover:text-tint">
                        {name}
                      </span>
                      {streamer.live ? (
                        <span
                          title="正在直播"
                          aria-label="正在直播"
                          className="size-1.5 shrink-0 rounded-full bg-tint-fill"
                        />
                      ) : null}
                    </div>
                    <p className="truncate text-caption text-label-tertiary">
                      {formatCompactOrg(streamer.org, streamer.division)}
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="text-caption font-medium tabular-nums text-label-secondary">
                      {formatCount(streamer.event_count)} 事件
                    </span>
                    <MiniSparkline values={sparkValues} width={54} height={14} area={false} />
                  </div>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
