import { Link } from "@tanstack/react-router"
import { ChevronLeft } from "lucide-react"
import { PageHeader, StatusBadge } from "@/components/glass"
import type { SessionDetail } from "@/lib/api"
import { formatDuration } from "@/lib/format"
import { useState, type ReactElement, type ReactNode } from "react"
import { describeSessionTimes, formatRecordedUntil } from "./session-format"

/**
 * 一组成对的「名称 + 值」。分隔点画在每一项的前面而不是后面：
 * 换行时不会在行尾留下一个孤零零的「·」，这也是手机上的常见毛病。
 */
function MetaItem({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex max-w-full items-baseline gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="text-label-tertiary">
        ·
      </span>
      {children}
    </span>
  )
}

/**
 * 场次头部：眉题是主播名，h1 是直播标题，下面一行是状态、时间段、时长和房间号。
 * 时间一律按北京时间（归档的固定时区，和访客所在的时区无关）。
 * 每一项自己不许换行，换行只发生在项与项之间。
 */
export function SessionCover({ session }: { session: SessionDetail }) {
  const [failed, setFailed] = useState(false)
  if (!session.cover_url || failed) return null
  return <img src={session.cover_url} alt="" referrerPolicy="no-referrer" decoding="async"
    className="aspect-video w-20 shrink-0 rounded-lg object-cover ring-1 ring-border sm:w-32" onError={() => setFailed(true)} />
}

export function SessionHeader({ session }: { session: SessionDetail }): ReactElement {
  const times = describeSessionTimes(session)
  const streamerLabel = session.streamer_name || `UID ${session.streamer_uid}`
  const eyebrow = session.streamer_uid ? (
    <Link
      to="/streamers/$uid"
      params={{ uid: session.streamer_uid }}
      search={{ range: "30" }}
      className="inline-flex items-center gap-0.5 text-footnote font-medium text-label-secondary transition-colors hover:text-tint"
    >
      <ChevronLeft className="size-3.5" aria-hidden="true" />
      <span>{streamerLabel}</span>
    </Link>
  ) : (
    session.streamer_name || undefined
  )

  return (
    <PageHeader
      className="mb-0 sm:mb-0"
      eyebrow={eyebrow}
      title={session.title || "这场直播没有标题"}
      description={
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5">
          <StatusBadge ended={session.ended} className="self-center" />
          <MetaItem>
            <span className="whitespace-normal text-balance tabular-nums">
              {times.range}<span className="inline-block">（北京时间）</span>
            </span>
          </MetaItem>
          <MetaItem>
            <span className="tabular-nums">{formatDuration(times.durationMs)}</span>
          </MetaItem>
          <MetaItem>
            <span className="tabular-nums">房间号 {session.room_id}</span>
          </MetaItem>
          {/* 「录到这里」不等于下播时间：进行中的场次要说明数据截至哪一刻 */}
          {session.ended ? null : (
            <MetaItem>
              <span className="tabular-nums">{formatRecordedUntil(session.observed_until_ms)}</span>
            </MetaItem>
          )}
        </span>
      }
    />
  )
}
