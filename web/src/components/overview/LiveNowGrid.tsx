import { StreamerAvatar } from "@/components/streamers/StreamerAvatar"
import type { SessionSummary, StreamerSummary } from "@/lib/api"
import { formatCount, formatDuration } from "@/lib/format"
import { Link } from "@tanstack/react-router"
import { ArrowRight, Radio } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"
import {
  buildLatestSessionByUid,
  displayStreamerName,
  formatCompactOrg,
  sessionDurationMs,
  sortLiveStreamers,
  streamerElapsedMs,
} from "./presenters"

export interface LiveNowGridProps {
  streamers: readonly StreamerSummary[]
  sessions: readonly SessionSummary[]
  isPending: boolean
}

interface GridCardItem {
  key: string
  live: boolean
  title: string
  streamerUid: string
  streamerName: string
  avatarUrl: string | null
  coverUrl: string | null
  tag: string
  metricText: string
  durationText: string | null
  sessionId: string | null
}

function CardLink({
  item,
  className,
  children,
}: {
  item: GridCardItem
  className?: string
  children: ReactNode
}) {
  if (item.sessionId) {
    return (
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: item.sessionId }}
        className={className}
      >
        {children}
      </Link>
    )
  }
  return (
    <Link
      to="/streamers/$uid"
      params={{ uid: item.streamerUid }}
      search={{ range: "30" }}
      className={className}
    >
      {children}
    </Link>
  )
}

/**
 * 方案 B · Section 2：「此刻正在直播」4 列 16:9 封面卡。
 * 无人开播时平滑降级为「近期精选场次」。
 */
export function LiveNowGrid({ streamers, sessions, isPending }: LiveNowGridProps) {
  const [mountMs] = useState(() => Date.now())
  const [nowMs, setNowMs] = useState(() => mountMs)
  const [failedUrls, setFailedUrls] = useState<Readonly<Record<string, boolean>>>({})

  const liveStreamers = sortLiveStreamers(streamers)
  const hasLive = liveStreamers.length > 0

  useEffect(() => {
    if (!hasLive) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [hasLive])

  const markFailed = (url: string) => {
    setFailedUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }))
  }

  const latestSessionByUid = buildLatestSessionByUid(sessions)
  const streamerByUid = new Map(streamers.map((streamer) => [streamer.streamer_uid, streamer]))

  const cards: GridCardItem[] = hasLive
    ? liveStreamers.slice(0, 4).map((streamer) => {
        const matched = latestSessionByUid.get(streamer.streamer_uid)
        const elapsed = streamerElapsedMs(streamer, nowMs, mountMs)
        return {
          key: `live-card-${streamer.streamer_uid}`,
          live: true,
          title:
            matched?.title.trim() ||
            streamer.title.trim() ||
            `${displayStreamerName(streamer.streamer_name, streamer.streamer_uid)} 的直播间`,
          streamerUid: streamer.streamer_uid,
          streamerName: displayStreamerName(streamer.streamer_name, streamer.streamer_uid),
          avatarUrl: streamer.avatar_url,
          coverUrl: matched?.cover_url ?? null,
          tag: formatCompactOrg(streamer.org, streamer.division),
          metricText:
            streamer.online_peak !== null
              ? `${formatCount(streamer.online_peak)} 在看`
              : `${formatCount(matched?.event_count ?? streamer.event_count)} 事件`,
          durationText: elapsed !== null ? formatDuration(elapsed) : null,
          sessionId: matched?.session_id ?? null,
        }
      })
    : sessions.slice(0, 4).map((session) => {
        const streamer = streamerByUid.get(session.streamer_uid)
        return {
          key: `session-card-${session.session_id}`,
          live: !session.ended,
          title:
            session.title.trim() ||
            `${displayStreamerName(session.streamer_name, session.streamer_uid)} 的直播归档`,
          streamerUid: session.streamer_uid,
          streamerName: displayStreamerName(session.streamer_name, session.streamer_uid),
          avatarUrl: streamer?.avatar_url ?? null,
          coverUrl: session.cover_url,
          tag: formatCompactOrg(streamer?.org ?? null, streamer?.division ?? null),
          metricText: `${formatCount(session.event_count)} 事件`,
          durationText: formatDuration(sessionDurationMs(session)),
          sessionId: session.session_id,
        }
      })

  const heading = hasLive ? "此刻正在直播" : "近期精选场次"
  const badgeCount = hasLive ? liveStreamers.length : Math.min(4, sessions.length)

  if (!isPending && cards.length === 0) {
    return null
  }

  return (
    <section aria-labelledby="live-now-heading" className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <h2 id="live-now-heading" className="text-title-3 font-semibold text-label">
            {heading}
          </h2>
          {!isPending && badgeCount > 0 ? (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-fill px-1.5 text-caption font-medium tabular-nums text-label-secondary">
              {badgeCount}
            </span>
          ) : null}
        </div>
        <Link
          to="/streamers"
          className="inline-flex shrink-0 items-center gap-1 rounded-md text-footnote font-medium text-label-secondary transition-colors hover:text-label focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          查看全部
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      {isPending && cards.length === 0 ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4" aria-hidden="true">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex flex-col gap-2">
              <div className="aspect-video w-full animate-pulse rounded-xl border border-separator bg-card" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-label/10" />
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {cards.map((item) => {
            const showCover = Boolean(item.coverUrl && !failedUrls[item.coverUrl])
            return (
              <CardLink
                key={item.key}
                item={item}
                className="group flex min-w-0 flex-col gap-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-card">
                  {showCover && item.coverUrl ? (
                    <img
                      src={item.coverUrl}
                      alt={item.title}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => markFailed(item.coverUrl!)}
                      className="size-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="relative flex size-full items-center justify-center bg-gradient-to-br from-[#27171f] via-[#1b1820] to-[#121215]"
                    >
                      <div className="absolute -left-6 -top-6 size-28 rounded-full bg-tint-fill/16 blur-2xl" />
                      <Radio className="relative size-6 text-white/35" />
                    </div>
                  )}

                  {/* 左上角归属胶囊 */}
                  <span className="pointer-events-none absolute left-2.5 top-2.5 max-w-[60%] truncate rounded-full bg-black/58 px-2 py-0.5 text-caption font-medium text-white/95 backdrop-blur-md">
                    {item.tag}
                  </span>

                  {/* 右上角绯红直播胶囊 */}
                  {item.live ? (
                    <span className="live-pulse-pill pointer-events-none absolute right-2.5 top-2.5">
                      <span className="size-1.5 rounded-full bg-white" aria-hidden="true" />
                      直播中
                    </span>
                  ) : null}

                  {/* 底部暗角信息条 */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/40 to-transparent px-2.5 pb-2.5 pt-8">
                    <div className="flex items-center gap-2">
                      <StreamerAvatar
                        src={item.avatarUrl}
                        className="size-7 rounded-full ring-1 ring-white/25"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-footnote font-semibold text-white">
                          {item.streamerName}
                        </p>
                        <p className="flex items-center gap-1.5 truncate text-caption tabular-nums text-white/80">
                          <span>{item.metricText}</span>
                          {item.durationText ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{item.durationText}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                <p className="truncate px-0.5 text-footnote font-medium text-label transition-colors group-hover:text-tint">
                  {item.title}
                </p>
              </CardLink>
            )
          })}
        </div>
      )}
    </section>
  )
}
