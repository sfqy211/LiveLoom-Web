import { Fragment, useCallback, useEffect, useState, useSyncExternalStore } from "react"
import { createRoot } from "react-dom/client"
import { day, time, uuidPattern, loadIndex, loadDetail, MissingSession } from "./archive"
import type { Interval, Session, SessionDetail } from "./archive"
import "./style.css"

type Resource<T> = { status: "loading" | "missing" | "failed" } | { status: "ready"; data: T }

function useArchive<T>(read: (signal: AbortSignal) => Promise<T>, revision: number): Resource<T> {
  const [state, setState] = useState<Resource<T>>({ status: "loading" })
  useEffect(() => {
    const controller = new AbortController()
    setState({ status: "loading" })
    read(controller.signal).then(data => {
      if (!controller.signal.aborted) setState({ status: "ready", data })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setState({ status: error instanceof MissingSession ? "missing" : "failed" })
    })
    return () => controller.abort()
  }, [read, revision])
  return state
}

function Feedback({ status, retry }: { status: "loading" | "missing" | "failed"; retry: () => void }) {
  return <div className="notice" role="status">
    <p>{status === "loading" ? "正在读取归档…" : status === "missing" ? "此场次已撤回或尚未公开。" : "归档暂时无法读取。"}</p>
    {status === "failed" && <button onClick={retry}>重新加载</button>}
    {status === "missing" && <a href="#/">返回场次目录</a>}
  </div>
}

function IndexPage() {
  const [revision, setRevision] = useState(0)
  const index = useArchive(loadIndex, revision)
  const [query, setQuery] = useState("")
  const [date, setDate] = useState("")
  const keyword = query.trim().toLowerCase()
  const results = index.status === "ready" ? index.data.filter(session =>
    (!date || day(session.live_start_ms) === date) &&
    (!keyword || session.streamer_name.toLowerCase().includes(keyword) || String(session.streamer_uid) === keyword)
  ) : []
  const clear = () => { setQuery(""); setDate("") }

  return <>
    <h1>直播归档</h1>
    <search className="filters" aria-label="筛选直播场次">
      <label>主播<input type="search" placeholder="主播名称或 UID" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label>开播日期<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      {(query || date) && <button className="clear" onClick={clear}>清除筛选</button>}
    </search>
    <section className="directory" aria-labelledby="directory-title">
      <div className="section-line"><h2 id="directory-title">场次目录</h2>
        {index.status === "ready" && <span aria-live="polite">共 {results.length.toLocaleString()} 场</span>}
      </div>
      {index.status !== "ready" ? <Feedback status={index.status} retry={() => setRevision(revision + 1)} />
        : results.length > 0 ? <ul className="sessions">{results.map(session =>
          <li key={session.session_id}><SessionRow session={session} /></li>)}</ul>
        : <div className="notice"><h3>{index.data.length ? "没有匹配的场次" : "尚无公开场次"}</h3>
          <p>{index.data.length ? "可以更换主播或开播日期。" : "首场录制发布后，可在这里查阅时间线。"}</p></div>}
    </section>
  </>
}

function SessionRow({ session }: { session: Session }) {
  return <a className="session-row" href={"#/sessions/" + session.session_id}>
    <span className="when"><time dateTime={new Date(session.live_start_ms).toISOString()}>{day(session.live_start_ms)}</time>
      <span>{time(session.live_start_ms)}</span></span>
    <span className="row-identity"><strong>{session.title || "未命名直播"}</strong><span>{session.streamer_name || "主播 " + session.streamer_uid}</span></span>
    <span className="count">{session.event_count.toLocaleString()} 条记录</span><span className="arrow" aria-hidden="true">↗</span>
  </a>
}

function intervalLabel(interval: Interval, start: number) {
  const stamp = (ms: number) => day(ms) === day(start) ? time(ms) : day(ms) + " " + time(ms)
  return stamp(interval.start_ms) + " 至 " + stamp(interval.end_ms)
}

function Coverage({ session }: { session: SessionDetail }) {
  const duration = session.observed_until_ms - session.live_start_ms
  const tracks = [
    { name: "已覆盖", className: "covered", ranges: session.coverage },
    { name: "缺口", className: "gap", ranges: session.gaps },
  ]
  return <section aria-labelledby="coverage-title"><div className="section-line"><h2 id="coverage-title">录制覆盖</h2></div>
    {duration > 0 && <div className="track" aria-hidden="true">{tracks.flatMap(track => track.ranges.map(range => {
      const start = Math.max(0, (range.start_ms - session.live_start_ms) / duration)
      const end = Math.min(1, (range.end_ms - session.live_start_ms) / duration)
      if (end <= start) return null
      return <span key={[track.className, range.start_ms, range.end_ms].join("-")} className={track.className} style={{ left: 100 * start + "%", width: 100 * (end - start) + "%" }} />
    }))}</div>}
    <div className="period"><span>开播 {time(session.live_start_ms)}</span>
      <span>观测至 {day(session.live_start_ms) !== day(session.observed_until_ms) && day(session.observed_until_ms) + " "}{time(session.observed_until_ms)}</span></div>
    <div className="intervals">{tracks.map(track => <details key={track.className}>
      <summary><i aria-hidden="true" className={track.className} />{track.name} <span>{track.ranges.length} 段</span></summary>
      {track.ranges.length ? <ul>{track.ranges.map(interval => <li key={interval.start_ms + "-" + interval.end_ms}>{intervalLabel(interval, session.live_start_ms)}</li>)}</ul> : <p>暂无{track.name}区间记录。</p>}
    </details>)}</div>
  </section>
}

function EventTimeline({ session }: { session: SessionDetail }) {
  const [limit, setLimit] = useState(100)
  const events = session.events.slice(0, limit)
  return <section aria-labelledby="timeline-title"><div className="section-line"><h2 id="timeline-title">事件时间线</h2><span>{session.events.length.toLocaleString()} 条记录</span></div>
    {events.length ? <ol className="events">{events.map((event, i) =>
      <Fragment key={event.message_id}>
        {(i === 0 || day(event.event_ts_ms) !== day(events[i - 1].event_ts_ms)) && <li className="event-date">{day(event.event_ts_ms)}</li>}
        <li className="event"><time dateTime={new Date(event.event_ts_ms).toISOString()}>{time(event.event_ts_ms)}</time>
          <span className={"kind " + event.kind}>{event.kind === "danmaku" ? "弹幕" : "字幕"}</span><span className="text">{event.text}</span></li>
      </Fragment>)}</ol> : <div className="notice"><p>本场尚无弹幕或字幕记录。</p></div>}
    {limit < session.events.length && <button className="more" onClick={() => setLimit(limit + 100)}>显示更多记录</button>}
  </section>
}

function DetailPage({ id }: { id: string }) {
  const read = useCallback((signal: AbortSignal) => loadDetail(id, signal), [id])
  const [revision, setRevision] = useState(0)
  const state = useArchive(read, revision)
  const session = state.status === "ready" ? state.data : null
  useEffect(() => {
    document.title = (session?.title || "场次详情") + " · 万象台"
    return () => { document.title = "直播归档 · 万象台" }
  }, [session])
  return <>
    <a className="back" href="#/">← 场次目录</a>
    {state.status !== "ready" ? <><h1>场次详情</h1><Feedback status={state.status} retry={() => setRevision(revision + 1)} /></>
      : session && <><h1 className="detail-title">{session.title || "未命名直播"}</h1>
        <div className="meta"><strong>{session.streamer_name || "主播 " + session.streamer_uid}</strong><span>房间 {session.room_id}</span><span>{day(session.live_start_ms)} 开播</span></div>
        <Coverage session={session} /><EventTimeline session={session} /></>}
  </>
}

const subscribe = (callback: () => void) => {
  window.addEventListener("hashchange", callback)
  return () => window.removeEventListener("hashchange", callback)
}

function App() {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash)
  const id = hash.split("/")[2]
  const atIndex = ["", "#", "#/"].includes(hash)
  useEffect(() => { window.scrollTo(0, 0) }, [hash])
  return <><a className="skip" href="#content" onClick={e => { e.preventDefault(); document.getElementById("content")?.focus() }}>跳到内容</a>
    <header><div className="wrap masthead"><a className="brand" href="#/"><span className="mark" aria-hidden="true"><i /><i /><i /><i /><i /></span>
      <strong>万象台</strong><span lang="en">LiveLoom</span></a><span className="edition">公开归档</span></div></header>
    <main id="content" className="wrap" tabIndex={-1}>{atIndex ? <IndexPage />
      : id && uuidPattern.test(id) && hash === "#/sessions/" + id ? <DetailPage key={id} id={id} />
      : <><h1>未找到页面</h1><a href="#/">返回场次目录</a></>}</main>
    <footer><div className="wrap">万象台<span>时间均为北京时间（UTC+8）</span></div></footer>
  </>
}

createRoot(document.getElementById("root")!).render(<App />)
