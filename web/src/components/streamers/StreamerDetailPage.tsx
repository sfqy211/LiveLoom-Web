import {
  ChromeButton,
  ChromeLink,
  MaterialCard,
  PageContainer,
  StateView,
  TopBar,
} from "@/components/glass"
import { useSessionPage, useStreamerProfile, SESSION_PAGE_SIZE } from "@/lib/api"
import { formatCount, formatDayLabel } from "@/lib/format"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { ChevronLeft, ChevronRight, Radio, RotateCcw } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"
import { Star } from "lucide-react"
import { toggleFavorite, useFavorites } from "@/lib/favorites"
import { ActivityHeatmap } from "./ActivityHeatmap"
import { describeStreamerError } from "./presenters"
import { Classification } from "./Classification"
import { StreamerAvatar } from "./StreamerAvatar"
import { describeClassification } from "./classification-copy"
import { RangeFilter } from "./RangeFilter"
import { rangeFrom, type RangeValue } from "./range-values"
import { SessionPreview } from "@/components/session/SessionDetailPage"
import type { CategoryFilter } from "@/components/session/session-format"
import { SessionCard } from "./SessionCard"

/** 点阵覆盖的天数，固定一年。 */
const HEATMAP_DAYS = 365

export interface StreamerDetailPageProps {
  /** 路径里的主播 UID（已校验非空）。 */
  uid: string
  sessionId?: string
  category: CategoryFilter
  onSessionChange: (sessionId: string) => void
  onCategoryChange: (category: CategoryFilter) => void
  /** 时间范围：`7` / `30` / … / `all`。 */
  range: RangeValue
  /** 精确到某一天；有值时忽略 range。 */
  day: string | undefined
  onRangeChange: (range: RangeValue) => void
  onDayChange: (day: string | undefined) => void
  /** 场次列表的页码，从 0 开始。 */
  page: number
  onPageChange: (page: number) => void
  /** 站内导航。 */
  nav: ReactNode
}

function Meta({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="text-label-tertiary">
        ·
      </span>
      {children}
    </span>
  )
}

/** 顶部身份区：名字、UID、房间号、收录区间与累计数字。 */
function ProfileHeader({
  streamer,
}: {
  streamer: NonNullable<ReturnType<typeof useStreamerProfile>["data"]>["streamer"]
}) {
  const saved = useFavorites().includes(streamer.streamer_uid)
  const [saveError, setSaveError] = useState(false)
  const first = formatDayLabel(formatArchiveDay(streamer.first_live_start_ms))
  const last = formatDayLabel(formatArchiveDay(streamer.last_live_start_ms))

  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 items-start gap-4">
        <StreamerAvatar src={streamer.avatar_url} size="md" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-all text-title-2 text-label sm:text-large-title">
              {streamer.streamer_name.trim() || `UID ${streamer.streamer_uid}`}
            </h1>
            <ChromeButton variant="glass" size="sm" aria-pressed={saved} title="收藏只保存在此浏览器"
              icon={<Star className={saved ? "fill-current text-tint" : undefined} />}
              onClick={() => setSaveError(!toggleFavorite(streamer.streamer_uid))}>
              {saved ? "已收藏" : "收藏"}
            </ChromeButton>
          </div>
          {saveError && <p role="alert" className="text-footnote text-danger">浏览器无法保存收藏，请检查本地存储权限。</p>}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-footnote text-label-secondary">
            <Classification org={streamer.org} division={streamer.division} aria-hidden="true" />
            <span className="sr-only">{describeClassification(streamer.org, streamer.division)}</span>
            <span className="tabular-nums">UID {streamer.streamer_uid}</span>
            <Meta>
              <span className="tabular-nums">房间 {streamer.room_id}</span>
            </Meta>
            {streamer.live ? (
              <Meta>
                <span className="flex items-center gap-1.5 text-success">
                  <Radio className="size-3.5" aria-hidden="true" />
                  正在直播
                </span>
              </Meta>
            ) : null}
            <Meta>
              <span>
                {first === last ? `收录于 ${first}` : `${first} 至 ${last}`}
              </span>
            </Meta>
          </p>
        </div>
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.session_count)}
          </dd>
          <dt className="mt-0.5 text-footnote text-label-secondary">场直播</dt>
        </div>
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.event_count)}
          </dd>
          <dt className="mt-0.5 text-footnote text-label-secondary">条事件</dt>
        </div>
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.watched)}
          </dd>
          <dt className="mt-0.5 text-footnote text-label-secondary">累计观看</dt>
        </div>
      </dl>
    </div>
  )
}

/**
 * 主播详情页。
 *
 * 三段：身份与累计数字 → 直播活跃度点阵 → 场次列表与记录阅读区。
 * 点阵和场次列表用的是同一份「最后一场开播日」锚点，所以「近 7 天」在两边是同一段。
 */
export function StreamerDetailPage({
  uid,
  sessionId,
  category,
  onSessionChange,
  onCategoryChange,
  range,
  day,
  onRangeChange,
  onDayChange,
  page,
  onPageChange,
  nav,
}: StreamerDetailPageProps) {
  // 点阵固定画一年（和 GitHub 的贡献图一致）：它回答「这个人一年里什么时候来过」，
  // 和下面列表选的时间段是两回事——列表可以缩到 7 天，点阵不该跟着只剩 7 列。
  const profile = useStreamerProfile(uid, { days: HEATMAP_DAYS })
  const streamer = profile.data?.streamer

  // 场次的日期范围：选了具体日期就只取那一天；否则以「最后一场开播日」为终点往回数。
  // 归档停更时，「近 7 天」仍然是主播真实活跃的最后一周。
  const endDay = profile.data?.end_day
  const from = day ? undefined : endDay ? rangeFrom(endDay, range) : undefined
  const offset = page * SESSION_PAGE_SIZE
  const sessions = useSessionPage({
    uid,
    date: day,
    from,
    to: day ?? endDay,
    offset,
    limit: SESSION_PAGE_SIZE,
    // 范围的终点来自详情接口：拿到之前不发请求，否则会先发一次没有区间限制的，
    // 白拿一份「全部场次」再丢掉
    enabled: profile.data !== undefined,
  })

  const browser = useRef<HTMLDivElement>(null)
  const list = sessions.data?.sessions ?? []
  const active = list.find((item) => item.session_id === sessionId) ?? list[0]
  const total = sessions.data?.total ?? 0
  const pageCount = Math.max(1, Math.ceil(total / SESSION_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)

  let content: ReactNode
  if (profile.isError) {
    // 404 不是「服务坏了」：这位主播没有被收录，重试也不会变。给回名录的出口。
    const missing = profile.error.kind === "missing"
    const copy = describeStreamerError(profile.error)
    content = (
      <StateView
        state={missing ? "empty" : "error"}
        headingLevel={1}
        title={missing ? "找不到这位主播" : copy.title}
        description={
          missing
            ? `归档里没有 UID 为 ${uid} 的主播。可能链接写错了，也可能他还没有被收录。`
            : copy.description
        }
        action={
          missing ? (
            <ChromeLink href="/streamers">回到主播名录</ChromeLink>
          ) : (
            <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void profile.refetch()}>
              重试
            </ChromeButton>
          )
        }
      />
    )
  } else if (profile.isPending || !streamer) {
    content = <StateView state="loading" headingLevel={1} rows={5} />
  } else {
    content = (
      <div className="flex flex-col gap-3">
        <ProfileHeader streamer={streamer} />

        <MaterialCard as="div" className="p-3 sm:p-4">
          <ActivityHeatmap
            startDay={profile.data.start_day}
            endDay={profile.data.end_day}
            days={profile.data.days}
            activity={profile.data.activity}
            selectedDay={day}
            onDayChange={onDayChange}
          />
        </MaterialCard>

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
              day={day}
              onDayChange={onDayChange}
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
                    : "这位主播在这段时间里没有开播。换一个更长的时间段试试，或者看全部场次。"
                }
                action={
                  day ? (
                    <ChromeButton onClick={() => onDayChange(undefined)}>回到时间段</ChromeButton>
                  ) : (
                    <ChromeButton onClick={() => onRangeChange("all")}>看全部场次</ChromeButton>
                  )
                }
              />
            ) : (
              <div
                ref={browser}
                className="grid min-w-0 scroll-mt-20 items-start gap-3 lg:grid-cols-[minmax(19rem,28%)_minmax(0,1fr)]"
              >
                <MaterialCard as="aside" aria-label="选择直播场次" className="min-w-0 p-1.5 sm:p-2 lg:sticky lg:top-20">
                  <ul
                    key={`${range}-${day}-${page}`}
                    role="list"
                    className="flex snap-x gap-1 overflow-x-auto lg:max-h-[calc(100svh-10rem)] lg:min-h-[min(30rem,60svh)] lg:flex-col lg:overflow-y-auto"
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
                      className="mt-1 flex flex-wrap items-center justify-between gap-1 border-t border-separator pt-1"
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
                </MaterialCard>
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
    )
  }

  return (
    <>
      <TopBar
        nav={nav}
        status
        leading={
          <ChromeLink href="/streamers" variant="bare" icon={<ChevronLeft />} aria-label="返回主播名录">
            主播
          </ChromeLink>
        }
      />
      <PageContainer>{content}</PageContainer>
    </>
  )
}
