import { ChromeButton, MaterialCard, StateView } from "@/components/glass"
import type { DanmakuMessage } from "@danmaku-kit/ui/types"
import type { ApiError } from "@/lib/api"
import { useId, type ReactElement } from "react"
import { describeSessionError, describeTimelineCount, timelineTitle, type CategoryFilter } from "./session-format"
import { EventTimeline } from "./timeline"

/** 加载骨架的行数，和一屏里能看到的行数相近，加载完才不会跳版。 */
const LOADING_ROWS = 12

export interface TimelineSectionProps {
  contained?: boolean
  framed?: boolean
  atMs?: number
  onReadingTime?: (time: number) => void
  filtered: boolean
  onAuthor: (author: string) => void
  hasPreviousPage: boolean
  isFetchingPreviousPage: boolean
  isFetchPreviousPageError: boolean
  fetchPreviousPage: () => void
  category: CategoryFilter
  events: DanmakuMessage[]
  /** 当前栏目在服务端的总数。 */
  total: number | undefined
  isPending: boolean
  isError: boolean
  error: ApiError | null
  isFetchingNextPage: boolean
  hasNextPage: boolean
  fetchNextPage: () => void
  refetch: () => void
  /** 空分类时回到「全部」。 */
  onViewAll: () => void
}

/**
 * 时间线区域的五种状态。占位状态用 StateView，它和正常内容是同一张材质卡片，切换时版面不跳。
 * 已经加载出一部分之后才失败的，保留已有的行，只在列表末尾给出错误和重试。
 */
export function TimelineSection({
  contained,
  framed = contained,
  atMs,
  onReadingTime,
  filtered,
  onAuthor,
  hasPreviousPage,
  isFetchingPreviousPage,
  isFetchPreviousPageError,
  fetchPreviousPage,
  category,
  events,
  total,
  isPending,
  isError,
  error,
  isFetchingNextPage,
  hasNextPage,
  fetchNextPage,
  refetch,
  onViewAll,
}: TimelineSectionProps): ReactElement {
  const headingId = useId()
  // 标题和空态都跟着当前分类走：看礼物时不该还写「弹幕记录」
  const title = timelineTitle(category)

  if (isPending) {
    return <StateView state="loading" rows={LOADING_ROWS} />
  }

  if (isError && events.length === 0) {
    return (
      <StateView
        state="error"
        title={`${title}没能加载`}
        description={error ? describeSessionError(error).description : "请稍后重试。"}
        action={
          <ChromeButton variant="filled" onClick={refetch}>
            重试
          </ChromeButton>
        }
      />
    )
  }

  if (events.length === 0) {
    if (filtered) {
      return (
        <StateView state="empty" title="没有匹配的记录" description="可以更换分类、调整时间范围或清除搜索条件。" />
      )
    }
    return (
      <StateView
        state="empty"
        title={category === "all" ? "这场直播没有记录到任何内容" : `这个分类下没有${title.replace("记录", "")}记录`}
        description={
          category === "all"
            ? "归档在这场直播里没有录到弹幕、礼物或动态。"
            : "这一场在其他分类下可能有记录。"
        }
        action={
          category === "all" ? undefined : (
            <ChromeButton variant="filled" onClick={onViewAll}>
              查看全部记录
            </ChromeButton>
          )
        }
      />
    )
  }

  // 重试期间错误状态还在（查询状态要等这次请求结束才变），这时该显示「加载中」而不是继续报错。
  const loadMoreError =
    isError && error && !isFetchPreviousPageError && !isFetchingNextPage
      ? { message: error.message, onRetry: fetchNextPage } : null

  const Section = framed ? "section" : MaterialCard
  return (
    <Section aria-labelledby={headingId}>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-separator pb-2">
        <h2 id={headingId} className="eyebrow">
          {title}
        </h2>
        <p className="text-caption tabular-nums text-label-tertiary">{describeTimelineCount(events.length, total)}</p>
      </div>
      {isFetchPreviousPageError && (
        <div className="mb-2">
          <ChromeButton size="sm" onClick={fetchPreviousPage}>重新加载更早的记录</ChromeButton>
        </div>
      )}
      <EventTimeline
        contained={contained}
        showTimestamp={framed}
        atMs={atMs}
        onReadingTime={onReadingTime}
        onAuthor={onAuthor}
        onStartReached={hasPreviousPage && !isFetchingPreviousPage && !isFetchPreviousPageError && !isFetchingNextPage
          ? fetchPreviousPage : undefined}
        className={contained ? "relative h-[clamp(20rem,55svh,42rem)] overflow-y-auto pr-1" : undefined}
        events={events}
        onEndReached={fetchNextPage}
        isFetchingNextPage={isFetchingNextPage}
        hasNextPage={hasNextPage}
        loadMoreError={loadMoreError}
        ariaLabel={title}
      />
    </Section>
  )
}
