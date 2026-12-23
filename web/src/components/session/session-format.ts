/**
 * 场次详情页的纯逻辑：分类与 URL 的换算、时间文案、错误文案。不碰 DOM 和 React，方便单独测试。
 */
import { formatArchiveDay, formatArchiveTime } from "@danmaku-kit/ui/display"
import { ApiError, type Category, type RoomChange, type SessionDetail } from "@/lib/api"
import { formatCount } from "@/lib/format"

/** 分类筛选的取值：三个栏目之外还有一个「全部」，它对应 URL 上不带 category。 */
export type CategoryFilter = "all" | Category

export const CATEGORY_FILTERS: ReadonlyArray<{ value: CategoryFilter; label: string }> = [
  { value: "all", label: "全部" },
  { value: "chat", label: "弹幕" },
  { value: "gift", label: "礼物" },
  { value: "activity", label: "动态" },
]

/** URL 上没有 category 就是全部。数据层已经把非法值丢掉了，这里只会收到合法值或 undefined。 */
export function toCategoryFilter(category: Category | undefined): CategoryFilter {
  return category ?? "all"
}

export function toSearchCategory(filter: CategoryFilter): Category | undefined {
  return filter === "all" ? undefined : filter
}

export function hasInteractionStats(session: SessionDetail) {
  return session.heat != null && (!session.heat.length || session.heat[0].chats !== undefined)
}

const COUNT_KEY = { chat: "chat", gift: "gift", activity: "activity" } as const satisfies Record<Category, keyof SessionDetail["event_counts"]>

/** 分段控件的文案。场次数据还没回来时只写栏目名，回来后带上数量。 */
export function categoryFilterLabel(
  filter: CategoryFilter,
  session?: Pick<SessionDetail, "event_count" | "event_counts">,
): string {
  const label = CATEGORY_FILTERS.find((option) => option.value === filter)?.label ?? "全部"
  if (!session) return label
  // 「全部」用后端的总数：万一有归不进三个栏目的旧事件，它仍然被算在总数里
  const count = filter === "all" ? session.event_count : session.event_counts[COUNT_KEY[filter]]
  return `${label} ${formatCount(count)}`
}

/** 时间线的标题跟着当前分类走：看礼物时标题不该还写「弹幕记录」。 */
export function timelineTitle(filter: CategoryFilter): string {
  switch (filter) {
    case "chat":
      return "弹幕记录"
    case "gift":
      return "礼物记录"
    case "activity":
      return "动态记录"
    default:
      return "全部记录"
  }
}

interface SessionTimesInput {
  live_start_ms: number
  observed_until_ms: number
  ended: boolean
  live_end_ms: number | null
}

export interface SessionTimes {
  /** 例：「2026-12-13 12:45 – 20:38」「2026-12-13 23:10 – 12-14 01:20」。北京时间。 */
  range: string
  durationMs: number
}

function clock(ms: number): string {
  return formatArchiveTime(ms, false)
}

/**
 * 头部的时间段和时长。
 *
 * - 已结束：开播时间到下播时间；后端没给出下播时间时退回「录到这里」的时刻。
 * - 进行中：开播时间到目前录到的时刻，时长还在增长，由页面另外标注「记录至」。
 * - 结束时刻早于开播时间属于坏数据，按零时长处理，不让负数出现在页面上。
 */
export function describeSessionTimes(session: SessionTimesInput): SessionTimes {
  const start = session.live_start_ms
  const rawEnd = (session.ended ? session.live_end_ms : null) ?? session.observed_until_ms
  const end = Math.max(start, rawEnd)

  const startDay = formatArchiveDay(start)
  const endDay = formatArchiveDay(end)
  let endText = clock(end)
  if (startDay !== endDay) {
    // 跨年时把结束那边的年份也写出来；同一年只写月日
    const sameYear = startDay.slice(0, 4) === endDay.slice(0, 4)
    endText = `${sameYear ? endDay.slice(5) : endDay} ${clock(end)}`
  }

  return {
    range: `${startDay} ${clock(start)} – ${endText}`,
    durationMs: end - start,
  }
}

/** 进行中的场次还在录，头部要说明数据截至哪一刻。 */
export function formatRecordedUntil(observedUntilMs: number): string {
  return `记录至 ${formatArchiveTime(observedUntilMs, false)}`
}

/** 一次变更的分区：「二级分区 / 一级分区」。两者都没有时说明后端没记下分区名。 */
export function describeRoomAreas(change: RoomChange): string {
  if (!change.area && !change.parent_area) return "分区未记录"
  return `${change.area ?? "—"} / ${change.parent_area ?? "—"}`
}

/** 时间线标题旁的数量：没加载完时写清楚「已加载多少、一共多少」。 */
export function describeTimelineCount(loaded: number, total: number | undefined): string {
  if (total === undefined) return `已加载 ${formatCount(loaded)} 条`
  return loaded < total
    ? `已加载 ${formatCount(loaded)} 条，共 ${formatCount(total)} 条`
    : `共 ${formatCount(total)} 条`
}

/** 浏览器标签页的标题。 */
export function sessionPageTitle(session: Pick<SessionDetail, "title" | "streamer_name">): string {
  return `${session.title} · ${session.streamer_name} · 万象台`
}

export interface SessionErrorCopy {
  title: string
  /** 说清楚能做什么。 */
  description: string
  /** 数据层给的中文原因，原样展示，方便排查。 */
  detail: string
  /** 重试有没有意义：找不到、参数无效时重试多少次都一样。 */
  canRetry: boolean
}

/** 按错误的种类给出说法。数据层已经把错误归好类。 */
export function describeSessionError(error: ApiError): SessionErrorCopy {
  switch (error.kind) {
    case "missing":
      return {
        title: "找不到这场直播",
        description: "链接可能有误，或者这场直播不存在、已被撤回。可以从归档目录重新找一场。",
        detail: error.message,
        canRetry: false,
      }
    case "invalid":
      return {
        title: "这个请求无法完成",
        description: "链接里的参数无效。请从归档目录重新进入这场直播。",
        detail: error.message,
        canRetry: false,
      }
    case "network":
      return {
        title: "没能连上归档服务",
        description: "请检查网络连接后重试；如果网络正常，可能是归档服务暂时不可用。",
        detail: error.message,
        canRetry: true,
      }
    case "parse":
      return {
        title: "归档数据读不出来",
        description: "归档服务返回的内容和预期不符，可能是它正在更新。稍后再试；如果一直如此，请联系站点维护者。",
        detail: error.message,
        canRetry: true,
      }
    case "http":
      return {
        title: "归档服务出了点问题",
        description: "服务返回了错误，通常稍后重试就能恢复。",
        detail: error.message,
        canRetry: true,
      }
  }
}
