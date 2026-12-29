import { Link } from "@tanstack/react-router"
import { ChevronLeft, ChevronRight, RotateCcw } from "lucide-react"
import { useEffect, useId, useMemo, useState, type ReactNode } from "react"
import {
  ChromeButton,
  PageContainer,
  StateView,
} from "@/components/glass"
import {
  useSongbookCalendar,
  useSongbookSessionSongs,
  useStreamerProfile,
  type SongbookCalendarSession,
  type SongbookSessionSong,
} from "@/lib/api"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { formatCount, formatDayLabel, formatTime } from "@/lib/format"
import { describeSong } from "@/components/session/song-copy"
import { InlineError } from "@/components/session/InlineError"
import { StreamerHeader, StreamerLoading, StreamerTopBar, StreamerUnavailable } from "@/components/streamers/StreamerHeader"
import { IdentificationBadge } from "./IdentificationBadge"
import { ScheduleCalendar } from "./ScheduleCalendar"
import {
  absoluteStart,
  beijingMonth,
  currentBeijingMonth,
  describeBeijingTime,
  describeSongbookError,
  formatOffsetClock,
  loadedAtMs,
  monthLabel,
  shiftMonth,
} from "./songbook-copy"

/** 和「场次」页签用同一份资料缓存，切页签时头部不用重新加载。 */
const PROFILE_DAYS = 365

export interface StreamerSchedulePageProps {
  /** 路径里的主播 UID（已校验）。 */
  uid: string
  /** 正在看的那个月（北京时间 YYYY-MM）。路由已经填好默认值。 */
  month: string
  /** URL 上选中的日期；没有就默认看这个月最近一个有场次的日期。 */
  day?: string
  onMonthChange: (month: string) => void
  onDayChange: (day: string | undefined) => void
  /** 站内导航。 */
  nav: ReactNode
}

/**
 * 日程页：按月看这位主播哪天播了，点选一天看每场唱了什么。
 * 每首歌是一条到场次对应时刻的链接。
 */
export function StreamerSchedulePage({ uid, month, day, onMonthChange, onDayChange, nav }: StreamerSchedulePageProps) {
  const profile = useStreamerProfile(uid, { days: PROFILE_DAYS })
  const calendar = useSongbookCalendar(uid, month)
  const streamer = profile.data?.streamer

  const title = streamer ? `${streamer.streamer_name.trim() || `UID ${uid}`}的日程 · 万象台` : null
  useEffect(() => {
    if (title) document.title = title
  }, [title])

  const byDay = useMemo(
    () => new Map(calendar.data?.days.map((entry) => [entry.date, entry.sessions] as const) ?? []),
    [calendar.data],
  )
  // 没选日期时看这个月最近一个有场次的日期；月历和下面的清单都跟着它
  const latestDay = calendar.data?.days.at(-1)?.date
  const effectiveDay = day ?? latestDay
  const selected = calendar.data?.days.find((entry) => entry.date === effectiveDay)
  const isCurrentMonth = month === beijingMonth(loadedAtMs)

  if (profile.isError && profile.error) {
    return (
      <>
        <StreamerTopBar nav={nav} />
        <PageContainer>
          <StreamerUnavailable uid={uid} error={profile.error} onRetry={() => void profile.refetch()} />
        </PageContainer>
      </>
    )
  }

  if (profile.isPending || !streamer) {
    return (
      <>
        <StreamerTopBar nav={nav} />
        <PageContainer>
          <StreamerLoading tab="schedule" />
        </PageContainer>
      </>
    )
  }

  return (
    <>
      <StreamerTopBar nav={nav} />
      <StreamerHeader streamer={streamer} tab="schedule" />
      <PageContainer className="pt-4 sm:pt-5">
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(18rem,26rem)_minmax(0,1fr)]">
          <section aria-labelledby="schedule-month-heading" className="min-w-0 lg:border-r lg:border-separator lg:pr-5">
            <div className="flex flex-wrap items-center gap-2">
              <ChromeButton size="sm" icon={<ChevronLeft />} aria-label="上个月" onClick={() => onMonthChange(shiftMonth(month, -1))} />
              <h2 id="schedule-month-heading" className="min-w-0 text-title-3 tabular-nums text-label">{monthLabel(month)}</h2>
              <ChromeButton size="sm" icon={<ChevronRight />} aria-label="下个月" onClick={() => onMonthChange(shiftMonth(month, 1))} />
              {!isCurrentMonth && (
                <ChromeButton size="sm" variant="filled" onClick={() => {
                  // 「本月」在点击的那一刻现算，标签页跨过零点也不会指到上个月
                  onMonthChange(currentBeijingMonth())
                  onDayChange(undefined)
                }}>
                  回到本月
                </ChromeButton>
              )}
            </div>
            <div className="mt-3 rounded-xl border border-border bg-card p-2 sm:p-3">
              {calendar.isPending ? (
                <StateView state="loading" rows={5} className="p-0 shadow-none" />
              ) : calendar.isError && calendar.error ? (
                <StateView
                  state="error"
                  title={describeSongbookError(calendar.error, "日程").title}
                  description={describeSongbookError(calendar.error, "日程").description}
                  className="p-0 shadow-none"
                  action={<ChromeButton size="sm" variant="filled" icon={<RotateCcw />} onClick={() => void calendar.refetch()}>重试</ChromeButton>}
                />
              ) : calendar.data ? (
                <>
                  <ScheduleCalendar month={month} byDay={byDay} selectedDay={effectiveDay} onSelectDay={onDayChange} />
                  {calendar.data.truncated && (
                    <p role="status" className="mt-2 text-caption text-label-secondary">
                      这个月的场次没有列全，更早的记录没有显示。
                    </p>
                  )}
                </>
              ) : null}
            </div>
            <p className="mt-2 text-footnote text-label-secondary">
              日期按北京时间。带场次数的日期可以点选，看那一天每场唱了什么。
            </p>
          </section>

          <section aria-labelledby="schedule-day-heading" className="min-w-0 scroll-mt-20">
            {calendar.isPending ? (
              <StateView state="loading" rows={4} />
            ) : calendar.isError ? null : !selected ? (
              <StateView
                state="empty"
                title={day ? "这一天没有直播记录" : calendar.data?.days.length ? "这个月没有可看的日期" : "这个月没有直播记录"}
                description={
                  day
                    ? `${formatDayLabel(day)}（${day}）没有这位主播的场次。可以换个日期。`
                    : "可以切换到上个月或下个月，或者回到本月。"
                }
                action={day ? <ChromeButton onClick={() => onDayChange(undefined)}>看最近有直播的一天</ChromeButton> : undefined}
              />
            ) : (
              <div className="flex flex-col gap-5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-separator pb-2.5">
                  <h2 id="schedule-day-heading" className="text-title-3 text-label">{formatDayLabel(selected.date)}</h2>
                  <p className="text-footnote tabular-nums text-label-secondary">
                    {selected.date} · 共 {formatCount(selected.sessions.length)} 场
                  </p>
                </div>
                <div className="flex flex-col divide-y divide-separator">
                  {selected.sessions.map((session) => (
                    <ScheduleSession key={session.session_id} session={session} />
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </PageContainer>
    </>
  )
}

function Cover({ session }: { session: SongbookCalendarSession }) {
  const [failed, setFailed] = useState(false)
  // 封面是 B 站 CDN 的外链：必须不带 referrer，加载失败就当作没有封面
  if (!session.cover_url || failed) return null
  return (
    <img
      src={session.cover_url}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="aspect-video w-24 shrink-0 rounded-lg object-cover sm:w-32"
    />
  )
}

/** 一场直播：时间、标题、演唱计数，下面默认展开这一场的演唱清单。 */
function ScheduleSession({ session }: { session: SongbookCalendarSession }) {
  const [open, setOpen] = useState(true)
  const headingId = useId()
  const panelId = useId()
  const start = formatArchiveDay(session.live_start_ms)
  const end = session.live_end_ms === null ? "进行中" : formatTime(session.live_end_ms, false)

  return (
    <article aria-labelledby={headingId} className="min-w-0 py-5 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <Cover key={session.session_id + session.cover_url} session={session} />
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="break-all text-body font-semibold text-label">
            {session.title.trim() || "未填写标题的直播"}
          </h3>
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-footnote tabular-nums text-label-secondary">
            <span>{formatDayLabel(start)} {formatTime(session.live_start_ms, false)} – {end}</span>
            <span aria-hidden="true">·</span>
            <span>房间 {session.room_id}</span>
          </p>
          <p className="mt-1 text-footnote text-label-secondary">
            {session.song_count > 0
              ? <>演唱 {formatCount(session.song_count)} 首 · 已识别 {formatCount(session.identified_count)} 首</>
              : "本场没有演唱记录"}
          </p>
        </div>
        {session.song_count > 0 && (
          <ChromeButton size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
            {open ? "收起" : "展开"}
          </ChromeButton>
        )}
      </div>
      {open && session.song_count > 0 && (
        <div id={panelId} className="mt-3 border-t border-separator pt-2.5">
          <ScheduleSongList sessionId={session.session_id} liveStartMs={session.live_start_ms} />
        </div>
      )}
    </article>
  )
}

function ScheduleSongList({ sessionId, liveStartMs }: { sessionId: string; liveStartMs: number }) {
  const songs = useSongbookSessionSongs(sessionId)
  if (songs.isPending) return <StateView state="loading" rows={3} className="p-0 shadow-none" />
  if (songs.isError && songs.error) {
    const copy = describeSongbookError(songs.error, "演唱清单")
    return (
      <InlineError
        message={songs.error.kind === "missing" ? "这一场已经不在了，可能刚被撤回。刷新页面后它会从日程里消失。" : `${copy.title}：${copy.description}`}
        onRetry={() => void songs.refetch()}
      />
    )
  }
  // 接口不保证顺序，按开唱时刻排
  const sorted = [...songs.data.songs].sort((a, b) => a.start_ms - b.start_ms)
  if (sorted.length === 0) return <p className="text-footnote text-label-secondary">本场没有演唱记录</p>
  return (
    <ol aria-label="本场演唱清单" className="divide-y divide-separator">
      {sorted.map((song, index) => (
        <ScheduleSongRow key={`${song.start_ms}-${index}`} song={song} sessionId={sessionId} liveStartMs={liveStartMs} />
      ))}
    </ol>
  )
}

/** 一首歌：直播内时间点 + 北京时间 + 歌名/歌手 + 状态。整行是到场次对应时刻的链接。 */
function ScheduleSongRow({ song, sessionId, liveStartMs }: {
  song: SongbookSessionSong
  sessionId: string
  liveStartMs: number
}) {
  const at = absoluteStart(liveStartMs, song.start_ms)
  const songLabel = describeSong(song)
  return (
    <li>
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId }}
        search={{ at }}
        className="-mx-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2 py-2 transition-colors hover:bg-row-hover focus-visible:outline-tint"
      >
        <span className="w-24 shrink-0 text-footnote font-medium tabular-nums text-tint">开播后 {formatOffsetClock(at - liveStartMs)}</span>
        <span className="w-20 shrink-0 text-caption tabular-nums text-label-secondary">{describeBeijingTime(at, liveStartMs)}</span>
        <span className="min-w-0 flex-1 basis-40">
          <span className="break-all text-subhead font-medium text-label">
            {songLabel.title}
            {songLabel.artist && <span className="text-label-secondary"> · {songLabel.artist}</span>}
          </span>
          {songLabel.type && <span className="ml-2 whitespace-nowrap text-caption text-label-secondary">{songLabel.type}</span>}
        </span>
        <IdentificationBadge status={song.identification.status} />
      </Link>
    </li>
  )
}
