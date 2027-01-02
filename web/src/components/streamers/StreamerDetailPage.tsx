import { ChromeButton, PageContainer, StateView } from "@/components/glass"
import { useSessionPage, useStreamerProfile, SESSION_PAGE_SIZE } from "@/lib/api"
import { formatCount, formatDayLabel } from "@/lib/format"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useRef, useState, useEffect, type ReactNode } from "react"
import { recordRecentStreamer } from "@/lib/recent-visits"
import { ActivityHeatmap } from "./ActivityHeatmap"
import { describeStreamerError } from "./presenters"
import { RangeFilter } from "./RangeFilter"
import { rangeFrom, type RangeValue, type SessionDates } from "./range-values"
import { SessionPreview } from "@/components/session/SessionDetailPage"
import type { CategoryFilter } from "@/components/session/session-format"
import { SessionCard } from "./SessionCard"
import { StreamerHeader, StreamerTopBar, StreamerUnavailable } from "./StreamerHeader"

/** 点阵覆盖的天数，固定一年。 */
const HEATMAP_DAYS = 365

export interface StreamerDetailPageProps {
  /** 路径里的主播 UID（已校验非空）。 */
  uid: string
  sessionId?: string
  category: CategoryFilter
  onSessionChange: (sessionId: string) => void
  onCategoryChange: (category: CategoryFilter) => void
  range: RangeValue
  dates?: SessionDates
  onRangeChange: (range: RangeValue) => void
  onDatesChange: (dates?: SessionDates) => void
  /** 场次列表的页码，从 0 开始。 */
  page: number
  onPageChange: (page: number) => void
  /** 站内导航。 */
  nav: ReactNode
}

/**
 * 主播详情页（「场次」页签）。
 *
 * 通栏柔焦头部与页签 → 直播活跃度点阵 → 场次列表与记录阅读区。
 * 点阵和场次列表用的是同一份「最后一场开播日」锚点，所以「近 7 天」在两边是同一段。
 */
export function StreamerDetailPage({
  uid,
  sessionId,
  category,
  onSessionChange,
  onCategoryChange,
  range,
  dates,
  onRangeChange,
  onDatesChange,
  page,
  onPageChange,
  nav,
}: StreamerDetailPageProps) {
  // 点阵固定画一年（和 GitHub 的贡献图一致）：它回答「这个人一年里什么时候来过」，
  // 和下面列表选的时间段是两回事——列表可以缩到 7 天，点阵不该跟着只剩 7 列。
  // 三个页签共用同一份资料缓存：切到歌单或日程时头部不用重新加载。
  const profile = useStreamerProfile(uid, { days: HEATMAP_DAYS })
  const streamer = profile.data?.streamer
  const visitedUid = streamer?.streamer_uid

  useEffect(() => {
    if (visitedUid) recordRecentStreamer(visitedUid)
  }, [visitedUid])

  const day = dates && dates.from === dates.to ? dates.from : undefined
  const to = dates?.to ?? profile.data?.end_day
  const from = dates?.from ?? (to ? rangeFrom(to, range) : undefined)
  const offset = page * SESSION_PAGE_SIZE
  const sessions = useSessionPage({
    uid,
    ...(day ? { date: day } : { from, to }),
    offset,
    limit: SESSION_PAGE_SIZE,
    // 范围的终点来自详情接口：拿到之前不发请求，否则会先发一次没有区间限制的，
    // 白拿一份「全部场次」再丢掉
    enabled: Boolean(profile.data && from && to),
  })

  const browser = useRef<HTMLDivElement>(null)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const list = sessions.data?.sessions ?? []
  const active = list.find((item) => item.session_id === sessionId) ?? list[0]
  const total = sessions.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / SESSION_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)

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

  if (profile.isPending || !streamer || !profile.data) {
    return (
      <>
        <StreamerTopBar nav={nav} />
        <PageContainer>
          <StateView state="loading" headingLevel={1} rows={5} />
        </PageContainer>
      </>
    )
  }

  const backdropUrl = active?.cover_url ?? list[0]?.cover_url ?? streamer.avatar_url

  return (
    <>
      <StreamerTopBar nav={nav} />
      <StreamerHeader streamer={streamer} tab="sessions" backdropUrl={backdropUrl} />
      <PageContainer className="pt-4 sm:pt-5">
        <div className="flex flex-col gap-5">
          <div className="border-b border-separator pb-3">
            <ActivityHeatmap
              startDay={profile.data.start_day}
              endDay={profile.data.end_day}
              days={profile.data.days}
              activity={profile.data.activity}
              dates={dates}
              onDatesChange={onDatesChange}
              expanded={calendarOpen}
              onExpandedChange={setCalendarOpen}
            />
          </div>

          <section aria-labelledby="streamer-sessions">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div className="flex items-baseline gap-3">
                <h2 id="streamer-sessions" className="text-title-3 text-label">
                  直播场次
                </h2>
                <p className="text-footnote tabular-nums text-label-secondary">
                  {sessions.data ? `共 ${formatCount(total)} 场` : "正在统计"}
                </p>
              </div>
              <RangeFilter
                range={range}
                onRangeChange={onRangeChange}
                dates={dates}
                onDatesChange={onDatesChange}
                calendarOpen={calendarOpen}
                onToggleCalendar={() => setCalendarOpen((open) => !open)}
              />
            </div>

            <div className="mt-4">
              {sessions.isError ? (
                (() => {
                  const copy = describeStreamerError(sessions.error)
                  return (
                    <StateView
                      state="error"
                      title={copy.title}
                      description={copy.description}
                      action={
                        <ChromeButton
                          variant="filled"
                          onClick={() => void sessions.refetch()}
                        >
                          重试
                        </ChromeButton>
                      }
                    />
                  )
                })()
              ) : sessions.isPending && sessions.fetchStatus !== "idle" ? (
                <StateView state="loading" rows={4} />
              ) : !active ? (
                <StateView
                  state="empty"
                  title={day ? "这一天没有直播" : "这个时间段没有直播"}
                  description={
                    day
                      ? `${formatDayLabel(day)}（${day}）没有这位主播的场次。可以换个日期，或者回到时间段查看。`
                      : "这段时间没有开播记录，可以在日历中选择其他日期。"
                  }
                  action={
                    dates ? <ChromeButton onClick={() => onDatesChange(undefined)}>回到近 {range} 天</ChromeButton> : undefined
                  }
                />
              ) : (
                <div
                  ref={browser}
                  className="grid min-w-0 scroll-mt-20 items-start gap-4 lg:grid-cols-[minmax(14.5rem,22%)_minmax(0,1fr)]"
                >
                  <aside
                    aria-label="选择直播场次"
                    className="min-w-0 lg:sticky lg:top-20 lg:border-r lg:border-separator lg:pr-3"
                  >
                    <ul
                      key={`${from}-${to}-${page}`}
                      role="list"
                      className="flex snap-x gap-1.5 overflow-x-auto lg:max-h-[calc(100svh-10rem)] lg:min-h-[min(30rem,60svh)] lg:flex-col lg:gap-1 lg:overflow-y-auto"
                      aria-busy={sessions.isPlaceholderData || undefined}
                    >
                      {list.map((session) => (
                        <SessionCard
                          key={session.session_id}
                          session={session}
                          selected={active.session_id === session.session_id}
                          onSelect={() => {
                            browser.current?.scrollIntoView?.({ block: "start" })
                            if (active.session_id !== session.session_id) onSessionChange(session.session_id)
                          }}
                        />
                      ))}
                    </ul>

                    {pageCount > 1 ? (
                      <nav
                        aria-label="场次分页"
                        className="mt-2 flex flex-wrap items-center justify-between gap-1 border-t border-separator pt-2"
                      >
                        <p className="text-footnote tabular-nums text-label-tertiary">
                          第 {currentPage + 1} / {pageCount} 页
                        </p>
                        <div className="flex items-center gap-2">
                          <ChromeButton
                            size="sm"
                            icon={<ChevronLeft />}
                            aria-label="上一页"
                            disabled={sessions.isPlaceholderData || currentPage <= 0}
                            onClick={() => onPageChange(currentPage - 1)}
                          >
                            上一页
                          </ChromeButton>
                          <ChromeButton
                            size="sm"
                            icon={<ChevronRight />}
                            aria-label="下一页"
                            disabled={sessions.isPlaceholderData || currentPage >= pageCount - 1}
                            onClick={() => onPageChange(currentPage + 1)}
                          >
                            下一页
                          </ChromeButton>
                        </div>
                      </nav>
                    ) : null}
                  </aside>
                  <SessionPreview
                    key={active.session_id}
                    sessionId={active.session_id}
                    category={category}
                    onCategoryChange={onCategoryChange}
                  />
                </div>
              )}
            </div>
          </section>
        </div>
      </PageContainer>
    </>
  )
}
