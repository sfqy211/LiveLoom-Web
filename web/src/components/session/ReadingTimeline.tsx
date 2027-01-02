import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useTimelineVirtualizer } from "./timeline/useTimelineVirtualizer"
import { useTimelineEnd } from "./timeline/useTimelineEnd"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { AudioLines, CircleHelp, Music2, Sparkles } from "lucide-react"
import { ChromeButton, ChromeSelect } from "@/components/glass"
import { useAdminSession, type EventSearch } from "@/lib/api"
import { defaultClient } from "@/lib/api/client"
import type { SessionDetail, Source, Sources } from "@/lib/api/schemas"
import { formatTime, formatDuration } from "@/lib/format"
import type { TimelineSectionProps } from "./TimelineSection"
import type { TimeRange } from "./SessionHeat"
import { readingBlocks, type Song } from "./readingBlocks"
import { describeSong, songName } from "./song-copy"
import { TimelineMessages } from "./TimelineMessages"
import { VersionCompare } from "./VersionCompare"

interface Props extends TimelineSectionProps {
  renderToolbar: (actions: ReactNode) => ReactNode
  search: EventSearch
  session: SessionDetail
  range?: TimeRange
  interval: number | false
  revision: number
  seek: (ms: number) => void
  onSongSource: (songs?: Song[]) => void
}

interface Choice {
  contributor?: string
  model?: string
  version?: string
}

function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback }
  catch { return fallback }
}

function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private browser */ }
}

function matches(r: Source, pref: Choice) {
  return (!pref.contributor || r.contributor_id === pref.contributor)
    && (!pref.model || r.model === pref.model)
    && (!pref.version || r.model_version === pref.version)
}

const label = (r: Source) => [
  r.own ? "我的上传" : "上传者 " + r.contributor_id.slice(0, 6),
  r.model, r.model_version, r.revision ? "修订 " + r.revision : "旧版", r.pinned ? "已置顶" : "",
].filter(Boolean).join(" · ")

/**
 * 时间线里一首歌的标题行。歌名优先用识别结果（歌名 · 歌手），没有识别结果时退回录制端的猜测；
 * 「待确认」带图标和底色，不只靠颜色。点歌名定位到开唱时的弹幕，右侧展开 / 收起这一段。
 */
function SongHeader({ song, closed, hiddenCount, onSeek, onToggle }: {
  song: Song
  closed: boolean
  hiddenCount: number | undefined
  onSeek: () => void
  onToggle: () => void
}) {
  const songLabel = describeSong(song)
  return (
    <div className="flex items-center gap-2 border-y border-tint/20 border-l-2 border-l-tint bg-tint/[0.06] px-2.5 py-2 text-footnote">
      <button className="min-w-0 flex-1 cursor-pointer text-left font-medium text-tint" onClick={onSeek} title={songName(song)}>
        <Music2 className="mr-1 inline size-4" aria-hidden="true" />
        {songLabel.title}
        {songLabel.artist && " · " + songLabel.artist}
        {songLabel.type && " · " + songLabel.type}
        {songLabel.review && (
          <>
            {" · "}
            <span className="inline-flex items-center gap-1 rounded-sm bg-fill px-1.5 py-px align-middle text-caption font-medium text-label-secondary">
              <CircleHelp className="size-3" aria-hidden="true" />
              待确认
            </span>
          </>
        )}
        {" · "}{formatTime(song.start_ms, true)} – {formatTime(song.end_ms, true)}
        {closed && " · 已载入 " + hiddenCount + " 条弹幕"}
        {song.source_count ? " · " + song.source_count + " 个来源" : ""}
      </button>
      <button className="shrink-0 cursor-pointer text-tint hover:opacity-80" aria-expanded={!closed} onClick={onToggle}>{closed ? "展开" : "收起"}</button>
    </div>
  )
}

export function ReadingTimeline(props: Props) {
  const identity = useAdminSession()
  const viewer = identity.data?.authenticated ? identity.data.account.id : "guest"
  const id = props.session.session_id
  const versions = useQuery({
    queryKey: ["admin", "sources", viewer, id],
    queryFn: ({ signal }) => defaultClient.fetchSources(id, signal),
    enabled: viewer !== "guest",
    refetchInterval: props.interval || 60_000,
    gcTime: 0, retry: false,
  })
  const sources = !versions.error && versions.data?.viewer === viewer ? versions.data : undefined
  return <>
    {versions.error && <p role="status" className="text-caption text-label-secondary">
      版本读取失败，已回退到公开内容。<button onClick={() => void versions.refetch()}>重试</button>
    </p>}
    <Reader key={viewer + id} {...props} viewer={viewer} sources={sources} />
  </>
}

function Reader({ viewer, sources, session, events, total, interval, range, revision, atMs, onAuthor, search, renderToolbar, contained,
  hasPreviousPage, hasNextPage, isFetchingNextPage, isFetchingPreviousPage, isPending, isError,
  fetchPreviousPage, fetchNextPage, refetch, seek, category, onSongSource, onReadingTime }: Props & { viewer: string; sources?: Sources }) {
  const id = session.session_id
  const storage = "liveloom.reader.v1." + viewer
  const globalKey = storage + ".default"
  const channelKey = storage + "." + session.streamer_uid
  const [pref, setPref] = useState<Choice>(() => read(channelKey, read(globalKey, {})))
  const [scope, setScope] = useState("channel")
  const [mode, setMode] = useState("both")
  const [selected, setSelected] = useState<string>()
  const [aiRun, setAiRun] = useState<string>()
  const [aiModel, setAiModel] = useState(() => read(channelKey + ".ai", ""))
  const [songRun, setSongRun] = useState<string>()
  const [locked, setLocked] = useState<string>()
  const [display, setDisplay] = useState(() => read(storage, { captions: true, ai: false, dense: false }))
  const [expandedReports, setExpandedReports] = useState(new Set<string>())
  const [folded, setFolded] = useState(new Set<number>())
  const [compare, setCompare] = useState<number>()
  const [message, setMessage] = useState("")
  const client = useQueryClient()
  const runs = sources?.runs.filter(r => r.kind === "subtitle") ?? []
  const preferred = runs.find(r => matches(r, pref))
  const current = runs.find(r => r.run_id === (selected ?? locked)) ?? preferred ?? runs[0]
  const selectedId = current?.run_id
  const lockedChoiceMissing = Boolean(selected && !runs.some(r => r.run_id === selected))
  // 直播刷新时沿用已选版本，避免新上传的版本改变阅读位置。
  if (interval && selectedId && selectedId !== locked) setLocked(selectedId)
  const analyses = sources?.runs.filter(r => r.kind === "analysis"
    && (r.input_run_id ? r.input_run_id === selectedId : r.contributor_id === current?.contributor_id)) ?? []
  const analysis = analyses.find(r => r.run_id === aiRun) ?? analyses.find(r => r.model === aiModel) ?? analyses[0]
  const songSources = sources?.runs.filter(r => r.kind === "song") ?? []
  const songs = useMemo(() => sources?.runs.find(r => r.run_id === songRun)?.intervals ?? session.songs ?? [],
    [songRun, sources, session.songs])
  useEffect(() => {
    onSongSource(songRun ? songs : undefined)
    return () => onSongSource(undefined)
  }, [songs, songRun, onSongSource])
  const { q, author } = search
  const hasCaptions = Boolean(session.subtitle_batches)
  const searching = Boolean(q || author)
  const captions = hasCaptions && !author && (Boolean(q) || display.captions)
  const hasAI = Boolean(session.analysis_reports) && (!sources || analyses.length > 0)
  const ai = hasAI && !author && (Boolean(q) || ((captions || !hasCaptions) && display.ai))
  const container = useRef<HTMLDivElement>(null)
  const anchor = useRef<number | undefined>(atMs)
  const previousKey = useRef("")
  const first = hasPreviousPage ? (events[0]?.timestamp ?? 0) * 1000 : Math.min(session.live_start_ms, (events[0]?.timestamp ?? Infinity) * 1000)
  const last = hasNextPage ? (events.at(-1)?.timestamp ?? 0) * 1000 + 1000 : Number.MAX_SAFE_INTEGER
  const from = Math.max(range?.fromMs ?? 0, first)
  const to = Math.min(range?.toMs ?? Number.MAX_SAFE_INTEGER, last)
  // 识别内容按完整选区搜索，即使当前页没有任何弹幕命中。
  const window = q
    ? { from_ms: range?.fromMs, to_ms: range?.toMs, q }
    : { from_ms: from, to_ms: to }
  const subs = useQuery({
    queryKey: ["admin", "reader", viewer, id, "subtitles", selectedId, window],
    queryFn: ({ signal }) => defaultClient.fetchSubtitles(id, signal, { ...window, run_id: selectedId }),
    enabled: captions && (Boolean(q) || (!isPending && to > from)),
    refetchInterval: interval, gcTime: 0, retry: false,
  })
  const summaries = useQuery({
    queryKey: ["admin", "reader", viewer, id, "analyses", selectedId, analysis?.run_id, window],
    queryFn: ({ signal }) => defaultClient.fetchAnalyses(id, signal, {
      ...window, run_id: analysis?.run_id, subtitle_run_id: selectedId,
    }),
    enabled: ai && (Boolean(q) || (!isPending && to > from)),
    refetchInterval: interval, gcTime: 0, retry: false,
  })
  const hiddenCounts = useMemo(() => {
    const counts = new Map<number, number>()
    for (const song of songs) {
      if (!folded.has(song.start_ms)) continue
      counts.set(song.start_ms, events.filter(e => e.timestamp * 1000 >= song.start_ms && e.timestamp * 1000 < song.end_ms).length)
    }
    return counts
  }, [songs, folded, events])
  const rows = useMemo(() => readingBlocks(from, to, events, captions ? subs.data?.segments ?? [] : [],
    ai ? summaries.data?.reports ?? [] : [], searching ? [] : songs, folded),
    [from, to, events, captions, subs.data, ai, summaries.data, songs, folded, searching])
  const { list, items: visibleItems, firstVisible, ready } = useTimelineVirtualizer({
    count: rows.length,
    anchorTo: !contained && atMs !== undefined ? "end" : "start",
    estimateSize: i => {
      const row = rows[i]
      return row.events.length * (display.dense ? 28 : 34) + row.captions.length * 42
        + row.reports.length * 90 + (row.header ? 40 : 0)
    },
    getItemKey: i => rows[i].time, overscan: 6,
    initialRect: { height: 540, width: 900 },
  }, container, contained ? container : undefined)
  function toggleReport(id: string) {
    setExpandedReports(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function toggle(s: Song) {
    anchor.current = s.start_ms
    const next = new Set(folded)
    if (next.has(s.start_ms)) next.delete(s.start_ms)
    else next.add(s.start_ms)
    setFolded(next)
  }
  const navigation = [category, revision, atMs].join("/")
  const loaded = !isPending && !(captions && subs.isLoading) && !(ai && summaries.isLoading)
  useLayoutEffect(() => {
    if (!ready || !loaded || !rows.length) return
    // 页面滚动只响应显式定位，首屏加载、追加记录或切换显示项时不要抢走窗口滚动位置。
    if (!contained && (previousKey.current === navigation || atMs === undefined)) return
    // 等定位提示和吸顶栏完成布局，再使用最新的列表偏移量。
    const frame = requestAnimationFrame(() => {
      if (previousKey.current !== navigation) {
        anchor.current = atMs ?? from
        const song = !searching && songs.find(s => atMs !== undefined && atMs >= s.start_ms && atMs < s.end_ms)
        if (song && folded.has(song.start_ms)) {
          const next = new Set(folded)
          next.delete(song.start_ms)
          setFolded(next)
          return
        }
      }
      previousKey.current = navigation
      const t = anchor.current ?? from
      let index = rows.length - 1
      while (index > 0 && rows[index].time > t) index--
      list.scrollToIndex(index, { align: "start" })
    })
    return () => cancelAnimationFrame(frame)
  }, [rows, navigation, loaded, list, from, atMs, folded, songs, searching, contained, ready])

  const sentinelRef = useTimelineEnd({
    events, enabled: !contained && loaded && rows.length > 0, hasNextPage, isFetchingNextPage,
    loadMoreError: isError, onEndReached: fetchNextPage,
  })
  const readingMs = rows[firstVisible ?? 0]?.time
  const reportTime = useEffectEvent((time: number) => onReadingTime?.(time))
  useEffect(() => {
    if (loaded && readingMs !== undefined) reportTime(readingMs)
  }, [loaded, readingMs, navigation])

  function choose(source?: Source) {
    setSelected(source?.run_id)
    setLocked(undefined)
    setAiRun(undefined)
    const choice = source ? {
      contributor: mode === "model" ? undefined : source.contributor_id,
      model: mode === "contributor" ? undefined : source.model,
      version: mode === "contributor" ? undefined : source.model_version ?? undefined,
    } : {}
    setPref(choice)
    if (scope !== "once") save(channelKey, scope === "global" ? null : choice)
    if (scope === "global") save(globalKey, choice)
  }
  function flip(key: keyof typeof display) {
    const next = { ...display, [key]: !display[key] }
    setDisplay(next)
    save(storage, next)
  }
  async function moderate(action: string) {
    const reason = globalThis.prompt(action === "withdraw" ? "撤回本场这个字幕版本并隐藏关联总结。请输入原因" : "请输入本次复核的依据")
    if (!reason?.trim() || !selectedId) return
    try {
      await defaultClient.sourceAction(id, selectedId, action, reason.trim())
      client.removeQueries({ queryKey: ["admin", "reader", viewer, id] })
      await client.invalidateQueries({ queryKey: ["admin", "sources", viewer, id] })
      await client.invalidateQueries({ queryKey: ["sessions", id] })
      setSelected(undefined)
      setMessage("版本已更新")
    } catch { setMessage("操作失败，请检查版本状态和权限。") }
  }
  const controls = (
    <div className="session-actions ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
      {!searching && hasCaptions && <ChromeButton size="sm" icon={<AudioLines aria-hidden="true" />} variant={captions ? "filled" : "plain"} onClick={() => flip("captions")} aria-pressed={captions}>字幕</ChromeButton>}
      {!searching && (captions || !hasCaptions) && hasAI && <ChromeButton size="sm" icon={<Sparkles aria-hidden="true" />} variant={ai ? "filled" : "plain"} onClick={() => flip("ai")} aria-pressed={ai}>AI 总结</ChromeButton>}
      {q && loaded && (
        <span role="status" className="text-footnote tabular-nums text-label-secondary">
          {[
            !isError && "消息 " + (total ?? events.length),
            captions && !subs.error && "字幕 " + (subs.data?.segments.length ?? 0),
            ai && !summaries.error && "AI 解析 " + (summaries.data?.reports.length ?? 0),
          ].filter(Boolean).join(" · ")}
        </span>
      )}
      {runs.length > 0 && (
        <ChromeSelect
          aria-label="字幕版本"
          size="sm"
          className="max-w-full"
          value={current && preferred && (selected || pref.model || pref.contributor) ? current.run_id : ""}
          onValueChange={(val) => choose(runs.find((r) => r.run_id === val))}
          options={[
            { value: "", label: "自动推荐" },
            ...runs.map((r) => ({ value: r.run_id, label: label(r) })),
          ]}
        />
      )}
      {ai && analyses.length > 0 && (
        <ChromeSelect
          aria-label="总结模型"
          size="sm"
          className="max-w-full"
          value={analysis?.run_id ?? ""}
          onValueChange={(val) => {
            setAiRun(val)
            const model = analyses.find((r) => r.run_id === val)?.model ?? ""
            setAiModel(model)
            save(channelKey + ".ai", model)
          }}
          options={analyses.map((r) => ({ value: r.run_id, label: label(r) }))}
        />
      )}
      {runs.length > 1 && <ChromeButton size="sm" onClick={() => setCompare(compare === undefined ? Math.max(anchor.current ?? from, current?.start_ms ?? from) : undefined)}>对比版本</ChromeButton>}
      {!searching && songSources.length > 1 && (
        <ChromeSelect
          aria-label="演唱来源"
          size="sm"
          className="max-w-full"
          value={songRun ?? ""}
          onValueChange={(val) => {
            setSongRun(val)
            setFolded(new Set())
          }}
          options={[
            { value: "", label: "演唱 · 多来源合并" },
            ...songSources.map((r) => ({ value: r.run_id, label: label(r) })),
          ]}
        />
      )}
      {!searching && songs.length > 0 && <ChromeButton size="sm" icon={<Music2 aria-hidden="true" />} onClick={() => setFolded(folded.size === songs.length ? new Set() : new Set(songs.map(s => s.start_ms)))}>
        {folded.size === songs.length ? "展开演唱" : "收起演唱"}
      </ChromeButton>}
      {!searching && songs.some(s => s.performance_type === "live_cover") && <ChromeButton size="sm" onClick={() =>
        setFolded(new Set(songs.filter(s => s.performance_type === "live_cover").map(s => s.start_ms)))}>仅收起翻唱</ChromeButton>}
      <ChromeButton size="sm" aria-pressed={display.dense} onClick={() => flip("dense")}>{display.dense ? "标准行距" : "紧凑行距"}</ChromeButton>
    </div>
  )
  return (
    <section className="min-w-0" aria-label="直播内容时间线">
      {renderToolbar(controls)}
      {current && <details className="my-2 text-caption text-label-secondary">
        <summary className="cursor-pointer">{preferred && !lockedChoiceMissing ? "" : "偏好版本缺席，临时采用 "}{label(current)}
          {current.coverage_ms != null && " · 有效窗口 " + formatDuration(current.coverage_ms)}
          {current.gaps != null && " · 间隔 " + current.gaps + " 处"}
        </summary>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ChromeSelect
            aria-label="记忆范围"
            size="sm"
            value={scope}
            onValueChange={setScope}
            options={[
              { value: "channel", label: "对此 UP 主记住" },
              { value: "once", label: "仅本次" },
              { value: "global", label: "全局默认" },
            ]}
          />
          <ChromeSelect
            aria-label="记忆内容"
            size="sm"
            value={mode}
            onValueChange={setMode}
            options={[
              { value: "both", label: "上传者和模型" },
              { value: "contributor", label: "仅上传者" },
              { value: "model", label: "仅模型" },
            ]}
          />
          <ChromeButton size="sm" onClick={() => choose(current)}>记住当前版本</ChromeButton>
          <ChromeButton size="sm" onClick={() => choose()}>恢复自动推荐</ChromeButton>
          {sources?.moderator && <ChromeButton size="sm" onClick={() => void moderate(current.pinned ? "unpin" : "pin")}>{current.pinned ? "取消置顶" : "复核置顶"}</ChromeButton>}
          {(sources?.moderator || current.own) && <ChromeButton size="sm" onClick={() => void moderate("withdraw")}>撤回本版</ChromeButton>}
          <span>Recorder {current.recorder_version ?? "版本未知"}</span>
          {sources?.ratings?.length ? <ol className="w-full">
            {[...sources.ratings].sort((a,b) => b.preferences / b.decisive - a.preferences / a.decisive).map(rating => {
              const source = runs.find(r => r.run_id === rating.run_id)
              return source ? <li key={rating.run_id}>{label(source)} · 偏好票 {rating.preferences} / {rating.decisive}
                · {rating.windows} 个片段 · {rating.reviewers} 人</li> : null
            })}
          </ol> : runs.length > 1 && <span>盲评样本不足，满 20 段及 5 名评审后显示偏好排行</span>}
        </div>
      </details>}
      {compare !== undefined && current && runs.length > 1 && <VersionCompare sessionId={id} viewer={viewer} at={compare}
        sources={runs} current={current} onChoose={r => {choose(r); setCompare(undefined)}} />}
      {message && <p role="status">{message}</p>}
      {isError && <ChromeButton size="sm" onClick={refetch}>重试弹幕</ChromeButton>}
      {captions && subs.error && <ChromeButton size="sm" onClick={() => void subs.refetch()}>重试字幕</ChromeButton>}
      {ai && summaries.error && <ChromeButton size="sm" onClick={() => void summaries.refetch()}>重试总结</ChromeButton>}
      <div
        className={
          current || (compare !== undefined && current && runs.length > 1) || message || isError || (captions && subs.error) || (ai && summaries.error)
            ? "mt-2 border-t border-separator"
            : "mt-2"
        }
      />
      {hasPreviousPage && <ChromeButton size="sm" disabled={isFetchingPreviousPage} onClick={fetchPreviousPage}>更早的记录</ChromeButton>}
      <div ref={container} role="feed" aria-label="同步时间线"
        className={contained ? "relative h-[clamp(20rem,55svh,44rem)] overflow-y-auto pr-1" : "relative"}
        onScroll={contained ? e => {
          const top = e.currentTarget.scrollTop
          const item = list.getVirtualItems().find(v => v.end > top + 1)
          if (item && loaded) anchor.current = rows[item.index]?.time
          if (top + e.currentTarget.clientHeight > list.getTotalSize() - 300 && hasNextPage && !isFetchingNextPage) fetchNextPage()
        } : undefined}>
        <div className="relative" style={{ height: list.getTotalSize() }}>
          {visibleItems.map(item => {
            const r = rows[item.index]
            const previous = rows[item.index - 1]
            const showTime = !previous || r.header || Math.floor(previous.time / 1000) !== Math.floor(r.time / 1000)
            const song = r.song
            const closed = song && folded.has(song.start_ms)
            return <article key={item.key} ref={list.measureElement} data-index={item.index}
              style={{ transform: `translateY(${item.start - list.options.scrollMargin}px)` }}
              className={"group/second absolute inset-x-0 top-0 " + (song ? "bg-tint/[0.03] " : "") + (!closed ? "border-b border-separator/50" : "")}>
              {song && r.header && <SongHeader song={song} closed={Boolean(closed)} hiddenCount={hiddenCounts.get(song.start_ms)}
                onSeek={() => seek(song.start_ms)} onToggle={() => toggle(song)} />}
              {!closed && <TimelineMessages
                row={r}
                showTime={showTime}
                dense={display.dense}
                searchTerm={q}
                expandedReports={expandedReports}
                toggleReport={toggleReport}
                onAuthor={onAuthor}
                seek={seek}
              />}
            </article>
          })}
        </div>
        {!rows.length && <p className="py-6 text-center text-footnote text-label-secondary">{!loaded ? "正在读取时间线…" : searching ? "没有匹配的记录" : "此时段没有可见记录"}</p>}
      </div>
      {!contained && <div ref={sentinelRef} aria-hidden="true" />}
      {hasNextPage && <ChromeButton size="sm" disabled={isFetchingNextPage} onClick={fetchNextPage}>加载后续记录</ChromeButton>}
    </section>
  )
}
