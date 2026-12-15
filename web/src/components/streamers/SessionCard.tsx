import { StatusBadge } from "@/components/glass"
import type { SessionSummary } from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatTime } from "@/lib/format"
import { Link } from "@tanstack/react-router"
import { Film } from "lucide-react"
import { useState } from "react"
import { sessionTitle, sessionWhen } from "./session-summary"

export interface SessionCardProps {
  session: SessionSummary
  /** 把主播名写出来。主播详情页里不需要（页头就是主播），留给将来的聚合视图。 */
  showStreamer?: boolean
}

/**
 * 封面占位：没有封面图（老数据，或者录制节点还没升级）时不留一个破图，
 * 而是给一块带图标的材质底，保证每张卡片的高度和版面一致。
 */
function CoverFallback({ title }: { title: string }) {
  return (
    <div
      aria-hidden="true"
      className="flex size-full items-center justify-center bg-fill text-label-disabled"
    >
      <Film className="size-6" />
      <span className="sr-only">{title}</span>
    </div>
  )
}

/**
 * 场次卡片。封面上方是状态，下方是标题与时间。
 *
 * 封面来自 B 站的 `user_cover`，是外链：B 站 CDN 有防盗链，
 * 必须带 `referrerPolicy="no-referrer"`，否则会拿到一张 403 占位图。
 */
export function SessionCard({ session, showStreamer = false }: SessionCardProps) {
  // 封面是外链：地址失效、被防盗链拦下、服务端 404 都可能发生。
  // 加载失败就退回占位，不留一块空白——宁可没有图，也不要一个破图。
  const [coverFailed, setCoverFailed] = useState(false)
  const when = sessionWhen(session)
  const metrics = [`${formatCount(session.event_count)} 条事件`]
  if (session.watched !== null) metrics.push(`观看 ${formatCount(session.watched)}`)

  return (
    <li>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.session_id }}
        className="group flex flex-col overflow-hidden rounded-2xl bg-fill/40 transition-colors hover:bg-row-hover active:bg-row-active"
      >
        <div className="relative aspect-video w-full overflow-hidden bg-fill">
          {session.cover_url && !coverFailed ? (
            <img
              src={session.cover_url}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setCoverFailed(true)}
              className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <CoverFallback title={sessionTitle(session)} />
          )}
          <span className="absolute left-2 top-2">
            <StatusBadge ended={session.ended} />
          </span>
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1 p-3">
          <p className="line-clamp-2 text-subhead font-semibold text-label">{sessionTitle(session)}</p>
          <p className="flex flex-wrap items-center gap-x-1.5 text-caption text-label-secondary">
            <span className="tabular-nums">
              {formatDayLabel(formatDay(when.startMs))} {formatTime(when.startMs, false)}
            </span>
            {showStreamer ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{session.streamer_name}</span>
              </>
            ) : null}
          </p>
          <p className="mt-auto flex flex-wrap items-center gap-x-1.5 text-caption tabular-nums text-label-tertiary">
            {metrics.map((metric, index) => (
              <span key={metric} className="flex items-center gap-x-1.5">
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{metric}</span>
              </span>
            ))}
          </p>
        </div>
      </Link>
    </li>
  )
}
