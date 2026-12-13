import { StatusBadge } from "@/components/glass"
import { Link } from "@tanstack/react-router"
import { Fragment, type ReactNode } from "react"
import type { SessionSummary } from "@/lib/api"
import { formatDay, formatDayLabel, formatTime } from "@/lib/format"
import { sessionMetrics, sessionTitle, sessionWhen, type SessionWhen } from "./presenters"

/** <time> 带上机器可读的精确时刻，读屏软件和浏览器扩展都能取到，而不只是一个 HH:mm。 */
function Moment({ ms, children }: { ms: number; children?: ReactNode }) {
  return <time dateTime={new Date(ms).toISOString()}>{children ?? formatTime(ms, false)}</time>
}

/** 箭头只是视觉上的连接，读屏时换成文字，免得被念成「右箭头」。 */
function Arrow({ spoken }: { spoken: string }) {
  return (
    <>
      <span aria-hidden="true">{" → "}</span>
      <span className="sr-only">{spoken}</span>
    </>
  )
}

function WhenText({ when }: { when: SessionWhen }) {
  switch (when.kind) {
    case "live":
      return (
        <>
          <Moment ms={when.startMs} />
          <Arrow spoken="开始，" />
          记录至 <Moment ms={when.untilMs} />
        </>
      )
    case "start":
      return (
        <>
          <Moment ms={when.startMs} /> 开播
        </>
      )
    case "ended":
      if (when.endDay === "same") {
        return (
          <>
            <Moment ms={when.startMs} />
            <Arrow spoken="到" />
            <Moment ms={when.endMs} />
          </>
        )
      }
      if (when.endDay === "next") {
        return (
          <>
            <Moment ms={when.startMs} />
            <Arrow spoken="到" />
            次日 <Moment ms={when.endMs} />
          </>
        )
      }
      return (
        <>
          {formatDayLabel(formatDay(when.startMs))} <Moment ms={when.startMs} />
          <Arrow spoken="到" />
          {formatDayLabel(formatDay(when.endMs))} <Moment ms={when.endMs} />
        </>
      )
  }
}

export interface SessionRowProps {
  session: SessionSummary
}

/**
 * 一场直播。整行是指向场次详情的真链接：修饰键点击、中键点击照常在新标签页打开。
 */
export function SessionRow({ session }: SessionRowProps) {
  const when = sessionWhen(session)
  const metrics = sessionMetrics(session)

  return (
    <li>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: session.session_id }}
        className="flex items-start gap-3 rounded-2xl px-3 py-3 transition-colors hover:bg-row-hover active:bg-row-active sm:px-4"
      >
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 text-body font-semibold text-label">{sessionTitle(session)}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-footnote text-label-secondary">
            <span className="max-w-full truncate">{session.streamer_name}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              <WhenText when={when} />
            </span>
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-footnote tabular-nums text-label-tertiary">
            {metrics.map((metric, index) => (
              <Fragment key={metric}>
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span>{metric}</span>
              </Fragment>
            ))}
          </p>
        </div>
        <StatusBadge ended={session.ended} className="mt-0.5" />
      </Link>
    </li>
  )
}
