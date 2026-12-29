import { Classification } from "@/components/streamers/Classification"
import type { SessionSummary, StreamerSummary } from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatDuration, formatTime } from "@/lib/format"
import { Link } from "@tanstack/react-router"
import { Radio } from "lucide-react"
import { useState } from "react"
import { displayStreamerName, sessionDurationMs } from "./presenters"

export interface RecentSessionsListProps {
  sessions: readonly SessionSummary[]
  total: number
  streamers: readonly StreamerSummary[]
  isPending: boolean
}

/**
 * 方案 B · Section 3 左栏：「最新收录场次」。
 * 直接落于页面底色，采用发丝线分割的高密度列表行，避免厚重卡片套娃。
 */
export function RecentSessionsList({
  sessions,
  total,
  streamers,
  isPending,
}: RecentSessionsListProps) {
  const [todayDay] = useState(() => formatDay(Date.now()))
  const [failedUrls, setFailedUrls] = useState<Readonly<Record<string, boolean>>>({})

  const streamerByUid = new Map(streamers.map((streamer) => [streamer.streamer_uid, streamer]))
  const visible = sessions.slice(0, 8)

  const markFailed = (url: string) => {
    setFailedUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }))
  }

  return (
    <section aria-labelledby="recent-sessions-heading" className="flex min-w-0 flex-col">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 id="recent-sessions-heading" className="text-title-3 font-semibold text-label">
          最新收录场次
        </h2>
        {!isPending && total > 0 ? (
          <span className="shrink-0 text-caption tabular-nums text-label-tertiary">
            共 {formatCount(total)} 场
          </span>
        ) : null}
      </div>

      {isPending && visible.length === 0 ? (
        <div className="divide-y divide-separator border-t border-separator" aria-hidden="true">
          {Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-3.5 py-3">
              <div className="aspect-video w-24 shrink-0 animate-pulse rounded-lg bg-fill sm:w-28" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="h-4 w-3/4 animate-pulse rounded bg-fill" />
                <div className="h-3.5 w-1/3 animate-pulse rounded bg-fill" />
              </div>
              <div className="hidden h-4 w-20 animate-pulse rounded bg-fill sm:block" />
            </div>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="border-t border-separator py-8 text-center text-footnote text-label-secondary">
          暂无数据
        </div>
      ) : (
        <ul className="divide-y divide-separator border-t border-separator">
          {visible.map((session) => {
            const streamer = streamerByUid.get(session.streamer_uid)
            const showCover = Boolean(session.cover_url && !failedUrls[session.cover_url])
            const duration = formatDuration(sessionDurationMs(session))
            const day = formatDay(session.live_start_ms)
            const dayLabel = formatDayLabel(day, todayDay)
            const timeLabel = formatTime(session.live_start_ms)

            return (
              <li key={session.session_id}>
                <Link
                  to="/sessions/$sessionId"
                  params={{ sessionId: session.session_id }}
                  className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-row-hover focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring sm:gap-4"
                >
                  {/* 迷你 16:9 封面缩略图 */}
                  <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-lg bg-fill sm:w-28">
                    {showCover && session.cover_url ? (
                      <img
                        src={session.cover_url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() => markFailed(session.cover_url!)}
                        className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="grid size-full place-items-center bg-fill text-label-tertiary"
                      >
                        <Radio className="size-4" />
                      </span>
                    )}
                    {!session.ended ? (
                      <span
                        aria-label="直播中"
                        className="absolute bottom-1 left-1 size-2 rounded-full bg-tint-fill ring-2 ring-background"
                      />
                    ) : null}
                  </div>

                  {/* 中间：标题 + 主播 + 分类 */}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-subhead font-semibold text-label transition-colors group-hover:text-tint">
                      {session.title.trim() || "未命名直播"}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-label-secondary">
                      <span className="truncate">
                        {displayStreamerName(session.streamer_name, session.streamer_uid)}
                      </span>
                      {streamer ? (
                        <Classification
                          org={streamer.org}
                          division={streamer.division}
                          size="xs"
                          className="shrink-0"
                        />
                      ) : !session.ended ? (
                        <span className="inline-flex items-center rounded-sm bg-tint/10 px-1 py-px text-[10px] font-medium text-tint">
                          直播中
                        </span>
                      ) : null}
                    </div>
                  </div>

                  {/* 右侧：时长 / 事件数 / 时间（等宽数字） */}
                  <div className="hidden shrink-0 flex-col items-end gap-0.5 text-right tabular-nums sm:flex">
                    <span className="text-footnote font-medium text-label">{duration}</span>
                    <span className="text-caption text-label-tertiary">
                      {formatCount(session.event_count)} 条事件
                    </span>
                    <span className="text-caption text-label-tertiary">
                      {dayLabel} {timeLabel}
                    </span>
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
