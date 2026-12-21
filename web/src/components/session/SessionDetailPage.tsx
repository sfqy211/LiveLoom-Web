import {
  ApiError,
  useSessionDetail,
  useSessionEvents,
  useSessionOnline,
  useSessionRoomChanges,
  type SessionDetail,
} from "@/lib/api"
import { useEffect, type ReactElement, type ReactNode } from "react"
import {
  BackButton,
  ChromeButton,
  PageContainer,
  SegmentedControl,
  StateView,
  TopBar,
} from "@/components/glass"
import { OnlineCard } from "./OnlineCard"
import { RoomChangesCard } from "./RoomChangesCard"
import { SessionHeader } from "./SessionHeader"
import { SessionNotFound } from "./SessionNotFound"
import { SessionStats } from "./SessionStats"
import {
  CATEGORY_FILTERS,
  categoryFilterLabel,
  describeSessionError,
  sessionPageTitle,
  toSearchCategory,
  type CategoryFilter,
  type SessionErrorCopy,
} from "./session-format"
import { SessionTranscript } from "./SessionTranscript"
import { TimelineSection } from "./TimelineSection"

/** 进行中的场次还在录，各块数据按这个间隔刷新。 */
const LIVE_POLL_MS = 15_000

/** 加载骨架的行数：和真实内容的高度相近，加载完才不跳版。 */
const HEADER_SKELETON_ROWS = 4
const TIMELINE_SKELETON_ROWS = 12

/** 理论上不会用到：查询报错时一定带着 error。兜底成可重试的普通错误。 */
const UNKNOWN_ERROR = new ApiError("http", "归档服务返回了未知错误")

export interface SessionDetailPageProps {
  /** 已经通过 parseSessionId 校验的场次 ID。 */
  sessionId: string
  category: CategoryFilter
  onCategoryChange: (next: CategoryFilter) => void
}

function LoadingPage({ topBar }: { topBar: ReactNode }) {
  return (
    <>
      {topBar}
      <PageContainer>
        {/* 骨架阶段也保留这一页唯一的 h1：读屏软件在加载完成前就能知道当前在哪一页 */}
        <h1 className="sr-only">直播归档</h1>
        <StateView state="loading" rows={HEADER_SKELETON_ROWS} />
        <StateView state="loading" rows={TIMELINE_SKELETON_ROWS} className="mt-6" />
      </PageContainer>
    </>
  )
}

function ErrorPage({ topBar, copy, onRetry }: { topBar: ReactNode; copy: SessionErrorCopy; onRetry: () => void }) {
  return (
    <>
      {topBar}
      <PageContainer>
        <StateView
          state="error"
          headingLevel={1}
          title={copy.title}
          description={
            <>
              {copy.description}
              <span className="mt-2 block text-footnote text-label-tertiary">{copy.detail}</span>
            </>
          }
          action={
            <ChromeButton variant="filled" onClick={onRetry}>
              重试
            </ChromeButton>
          }
        />
      </PageContainer>
    </>
  )
}

interface SessionContentProps {
  sessionId: string
  session: SessionDetail
  category: CategoryFilter
  onCategoryChange: (next: CategoryFilter) => void
}

/**
 * 摘要回来之后的内容区。事件、在线、分区三个查询放在这里，是为了在 404 / 撤回时不去请求它们：
 * 摘要都没有的场次，后面的接口只会再回三次 404。
 */
function SessionContent({ sessionId, session, category, onCategoryChange }: SessionContentProps): ReactElement {
  const live = !session.ended
  const events = useSessionEvents(sessionId, {
    category: toSearchCategory(category),
    refetchInterval: live ? LIVE_POLL_MS : false,
  })
  const online = useSessionOnline(sessionId, { refetchInterval: live ? LIVE_POLL_MS : false })
  const roomChanges = useSessionRoomChanges(sessionId, { refetchInterval: live ? LIVE_POLL_MS : false })

  return (
    <>
      <SessionHeader session={session} />
      <div className="flex flex-col gap-6">
        <SessionStats session={session} />
        <OnlineCard
          samples={online.data}
          isPending={online.isPending}
          error={online.error}
          onRetry={() => void online.refetch()}
        />
        <RoomChangesCard
          changes={roomChanges.data}
          isPending={roomChanges.isPending}
          error={roomChanges.error}
          onRetry={() => void roomChanges.refetch()}
        />
        <SessionTranscript key={sessionId} session={session} interval={live ? LIVE_POLL_MS : false} />
        <TimelineSection
          category={category}
          events={events.events}
          total={events.total}
          isPending={events.isPending}
          isError={events.isError}
          error={events.error}
          isFetchingNextPage={events.isFetchingNextPage}
          hasNextPage={events.hasNextPage}
          fetchNextPage={events.fetchNextPage}
          refetch={events.refetch}
          onViewAll={() => onCategoryChange("all")}
        />
      </div>
    </>
  )
}

/**
 * 场次详情页。外壳（壁纸、main、页脚）由 __root.tsx 提供，这里只有顶栏和内容。
 *
 * 五种状态：
 * - 加载：头部和时间线各一块骨架；
 * - 找不到：整页换成 SessionNotFound（那一页只有它，标题是 h1）；
 * - 错误：按错误的种类给说法，能重试的给「重试」；
 * - 正常：头部、数据条、在线人数、分区变更、时间线；
 * - 边界（超长标题、缺失的可选字段、进行中的场次、空的分类）由各区块自己处理。
 */
export function SessionDetailPage({ sessionId, category, onCategoryChange }: SessionDetailPageProps): ReactElement {
  const session = useSessionDetail(sessionId)
  const data = session.data
  const live = data?.ended === false
  const { refetch: refetchSession } = session

  // 进行中的场次，「记录至」、观看、点赞和各栏目计数都还在涨，摘要自己也要刷新。
  // 数据层的轮询间隔只收常量，而要不要轮询取决于这场是否已结束——那正是它自己的数据，
  // 所以在这里按需定时刷新。
  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => void refetchSession(), LIVE_POLL_MS)
    return () => window.clearInterval(timer)
  }, [live, refetchSession])

  // 路由的 head() 拿不到查询数据，只能给兜底标题；场次回来之后再换成真正的标题。
  const title = data ? sessionPageTitle(data) : null
  useEffect(() => {
    if (title) document.title = title
  }, [title])

  const topBar = (
    <TopBar
      leading={<BackButton />}
      // 分类控件带着各栏目的数量，所以要等场次的计数回来才出现
      controls={
        data ? (
          <SegmentedControl<CategoryFilter>
            options={CATEGORY_FILTERS.map((option) => ({
              value: option.value,
              label: categoryFilterLabel(option.value, data),
            }))}
            value={category}
            onChange={onCategoryChange}
            aria-label="事件分类"
            className="w-full sm:w-auto"
          />
        ) : undefined
      }
    />
  )

  if (session.isPending) return <LoadingPage topBar={topBar} />

  if (session.isError) {
    const copy = describeSessionError(session.error ?? UNKNOWN_ERROR)
    // 找不到（不存在、已撤回）和参数无效：重试多少次都一样。页面开着的时候被撤回也走这里。
    if (!copy.canRetry) return <SessionNotFound />
    // 已经有数据、只是后台刷新失败：保留内容，不打断正在读的人
    if (!data) return <ErrorPage topBar={topBar} copy={copy} onRetry={() => void session.refetch()} />
  }

  // 不是加载中、也没报错却没有数据，按理不会发生；兜底成「找不到」，好过白屏
  if (!data) return <SessionNotFound />

  return (
    <>
      {topBar}
      <PageContainer>
        <SessionContent
          sessionId={sessionId}
          session={data}
          category={category}
          onCategoryChange={onCategoryChange}
        />
      </PageContainer>
    </>
  )
}
