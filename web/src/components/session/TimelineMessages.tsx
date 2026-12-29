import { AudioLines, ChevronDown, Sparkles, UserRoundSearch } from "lucide-react"
import { ArchiveMessage } from "@/components/danmaku"
import { formatTime } from "@/lib/format"
import type { ReadingBlock, Report } from "./readingBlocks"

interface SummaryProps {
  report: Report
  expanded: boolean
  onToggle: () => void
  seek: (time: number) => void
}

function Summary({ report, expanded, onToggle, seek }: SummaryProps) {
  return (
    <div className="max-w-4xl rounded-lg border border-system-indigo/15 bg-system-indigo/[0.07] px-3 py-2 text-footnote">
      <button
        type="button"
        className="flex w-full cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 text-left"
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <span className="inline-flex items-center gap-1 font-semibold text-system-indigo">
          <Sparkles className="size-3.5" aria-hidden="true" />AI 总结
        </span>
        <span className="text-caption tabular-nums text-label-secondary">
          {formatTime(report.window_start_ms, true)} – {formatTime(report.window_end_ms, true)}
        </span>
        <ChevronDown className={"ml-auto size-4 text-system-indigo " + (expanded ? "rotate-180" : "")} aria-hidden="true" />
      </button>
      <p className={"mt-1 whitespace-pre-wrap wrap-anywhere text-label " + (expanded ? "" : "line-clamp-2")}>
        {report.summary}
      </p>
      {expanded && (
        <div className="mt-2 grid gap-1 border-t border-system-indigo/15 pt-2 wrap-anywhere">
          {report.highlights.map((h, i) => (
            <button key={i} type="button" className="cursor-pointer text-left hover:text-tint" onClick={() => seek(h.at_ms)}>
              <time className="mr-2 tabular-nums text-tint">{formatTime(h.at_ms, true)}</time>
              <strong className="mr-2 font-medium">{h.title}</strong>{h.detail}
            </button>
          ))}
          {report.topics.length > 0 && <p>话题 · {report.topics.join("、")}</p>}
          {report.keywords.length > 0 && <p>关键词 · {report.keywords.join("、")}</p>}
          <p className="text-caption text-label-secondary">
            {report.model} · {report.danmaku_context_included ? "字幕与弹幕" : "仅字幕"}
          </p>
        </div>
      )}
    </div>
  )
}

interface MessagesProps {
  row: ReadingBlock
  showTime: boolean
  dense: boolean
  searchTerm?: string
  expandedReports: Set<string>
  toggleReport: (id: string) => void
  onAuthor: (author: string) => void
  seek: (time: number) => void
}

export function TimelineMessages({ row, showTime, dense, searchTerm, expandedReports, toggleReport, onAuthor, seek }: MessagesProps) {
  if (!row.captions.length && !row.events.length && !row.reports.length) return null
  const tagged = row.captions.length > 0 || row.reports.length > 0
  return (
    <div className={"flex min-w-0 items-start gap-2 sm:gap-3 " + (dense ? "py-px" : "py-1")}>
      <time className={"w-[7.5ch] shrink-0 text-caption tabular-nums text-label-tertiary " +
        (tagged ? "pt-2 " : "pt-1 ") + (showTime ? "" : "opacity-0 group-hover/second:opacity-100")}>
        {formatTime(row.time, true)}
      </time>
      <div className={"grid min-w-0 flex-1 " + (dense ? "gap-y-0.5" : "gap-y-1.5")}>
        {row.reports.map(report => {
          const key = report.report_id ?? String(report.generated_at_ms)
          const toggleKey = searchTerm ? JSON.stringify([key, searchTerm]) : key
          return <Summary key={key} report={report} expanded={Boolean(searchTerm) !== expandedReports.has(toggleKey)}
            onToggle={() => toggleReport(toggleKey)} seek={seek} />
        })}
        {row.captions.map((caption, i) => (
          <div key={caption.segment_id ?? i}
            className={"flex w-fit max-w-full items-start gap-2 rounded-r-lg border-l-2 border-tint/60 bg-tint/[0.06] px-2.5 " +
              (dense ? "py-1 text-footnote" : "py-1.5 text-subhead")}>
            <span className="inline-flex shrink-0 items-center gap-1 text-caption leading-[1.4rem] font-semibold text-tint">
              <AudioLines className="size-3.5" aria-hidden="true" />字幕
            </span>
            <p className="min-w-0 wrap-anywhere font-medium text-label">
              {caption.speaker && <span className="mr-1 text-tint">{caption.speaker}</span>}
              {caption.text}
            </p>
          </div>
        ))}
        {row.events.map(event => (
          <div key={event.id} className="group/message flex min-w-0 items-start gap-1 rounded-md hover:bg-row-hover">
            <ArchiveMessage event={event} onAuthor={onAuthor} className="min-w-0 flex-1 [&_.danmaku-message]:mb-0!" />
            {event.username.trim() && (
              <button type="button" className="shrink-0 cursor-pointer rounded-md p-1.5 text-label-secondary hover:text-tint [@media(hover:hover)]:opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100"
                title="按昵称筛选"
                aria-label={"只看 " + event.username + " 的记录"}
                onClick={() => onAuthor(event.username.trim())}>
                <UserRoundSearch className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}