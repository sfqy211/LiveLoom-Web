import { useState } from "react"
import { ChromeButton, MaterialCard, SearchField, StateView } from "@/components/glass"
import { useSessionAnalyses, useSessionSubtitles, type SessionDetail } from "@/lib/api"
import { formatCount, formatDay, formatTime } from "@/lib/format"
import { InlineError } from "./InlineError"

interface Props {
  session: SessionDetail
  interval: number | false
}

function clock(ms: number, start: number) {
  const day = formatDay(ms)
  return (day === formatDay(start) ? "" : day.slice(5) + " ") + formatTime(ms, true)
}

const PAGE_SIZE = 100

function Transcript({ session, interval }: Props) {
  const query = useSessionSubtitles(session.session_id, interval)
  const [search, setSearch] = useState("")
  const [limit, setLimit] = useState(PAGE_SIZE)
  if (query.isPending) return <StateView state="loading" rows={4} />
  if (query.error) return <InlineError message="字幕加载失败。" onRetry={() => void query.refetch()} />
  const segments = query.data.segments
  if (!segments.length) return <p className="text-subhead text-label-secondary">暂时没有字幕</p>
  const term = search.trim().toLowerCase()
  const results = term ? segments.filter((segment) => segment.text.toLowerCase().includes(term)) : segments

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SearchField value={search} aria-label="搜索字幕" placeholder="搜索字幕" onChange={(value) => {
          setSearch(value)
          setLimit(PAGE_SIZE)
        }} />
        <span role="status" className="text-footnote text-label-secondary">
          {results.length ? `共 ${formatCount(results.length)} 条字幕` : "没有匹配的字幕"}
        </span>
      </div>
      <div key={term} className="max-h-[55vh] overflow-y-auto" tabIndex={0} role="region" aria-label="字幕时间线">
        <ol className="divide-y divide-separator">
          {results.slice(0, limit).map((segment, index) => (
            <li key={index} className="flex items-baseline gap-3 py-2">
              <time className="shrink-0 text-caption tabular-nums text-label-secondary"
                title={`结束于 ${clock(segment.end_ms, session.live_start_ms)}`}>
                {clock(segment.start_ms, session.live_start_ms)}
              </time>
              <span className="min-w-0 whitespace-pre-wrap text-subhead wrap-anywhere">
                {segment.speaker && <strong className="mr-2">{segment.speaker}</strong>}
                {segment.text}
              </span>
            </li>
          ))}
        </ol>
        {limit < results.length && (
          <ChromeButton onClick={() => setLimit(limit + PAGE_SIZE)}>加载更多字幕</ChromeButton>
        )}
      </div>
    </div>
  )
}

function Reports({ session, interval }: Props) {
  const query = useSessionAnalyses(session.session_id, interval)
  if (query.isPending) return <StateView state="loading" rows={4} />
  if (query.error) return <InlineError message="AI 报告加载失败。" onRetry={() => void query.refetch()} />
  if (!query.data.reports.length) return <p className="text-subhead text-label-secondary">暂时没有 AI 报告</p>
  return (
    <div className="max-h-[55vh] divide-y divide-separator overflow-y-auto wrap-anywhere"
      tabIndex={0} role="region" aria-label="AI 分析报告">
      {query.data.reports.map((report) => (
        <article key={report.generated_at_ms} className="grid gap-2 py-3 first:pt-0">
          <h3 className="flex flex-wrap items-baseline gap-x-3 text-subhead font-semibold tabular-nums">
            {clock(report.window_start_ms, session.live_start_ms)} – {clock(report.window_end_ms, session.live_start_ms)}
            <span className="text-caption font-normal text-label-secondary">
              {report.danmaku_context_included ? "字幕与弹幕" : "仅字幕"} · {report.model}
            </span>
          </h3>
          <p className="whitespace-pre-wrap text-body">{report.summary}</p>
          {report.highlights.length > 0 && (
            <ul className="grid gap-1 text-subhead">
              {report.highlights.map((item, index) => (
                <li key={index}>
                  <time className="mr-2 tabular-nums text-label-secondary">{clock(item.at_ms, session.live_start_ms)}</time>
                  <strong className="mr-2">{item.title}</strong>{item.detail}
                </li>
              ))}
            </ul>
          )}
          {report.topics.length > 0 && <p className="text-footnote">话题 · {report.topics.join("、")}</p>}
          {report.keywords.length > 0 && (
            <p className="text-footnote text-label-secondary">关键词 · {report.keywords.join("、")}</p>
          )}
        </article>
      ))}
    </div>
  )
}

export function SessionTranscript({ session, interval }: Props) {
  const [view, setView] = useState<"subtitles" | "analyses" | null>(null)
  const { subtitle_batches: batches, analysis_reports: reports } = session
  if (batches === 0 && reports === 0) return null

  return (
    <MaterialCard>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="eyebrow mr-auto">直播内容</h2>
        {batches !== 0 && (
          <ChromeButton size="sm" variant={view === "subtitles" ? "filled" : "plain"}
            aria-expanded={view === "subtitles"} onClick={() => setView(view === "subtitles" ? null : "subtitles")}>
            字幕{batches != null && ` · ${formatCount(batches)} 批`}
          </ChromeButton>
        )}
        {reports !== 0 && (
          <ChromeButton size="sm" variant={view === "analyses" ? "filled" : "plain"}
            aria-expanded={view === "analyses"} onClick={() => setView(view === "analyses" ? null : "analyses")}>
            AI 报告{reports != null && ` · ${formatCount(reports)} 份`}
          </ChromeButton>
        )}
      </div>
      {view && (
        <div className="mt-4 border-t border-separator pt-4">
          {view === "subtitles" ? <Transcript session={session} interval={interval} /> : <Reports session={session} interval={interval} />}
        </div>
      )}
    </MaterialCard>
  )
}
