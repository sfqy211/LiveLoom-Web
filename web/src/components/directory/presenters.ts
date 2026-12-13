/**
 * 目录页的展示规则：分组、时间段、次要数据、各种状态的文案。
 * 全部是纯函数，组件只负责把它们画出来。
 */
import { ApiError, SESSION_LIST_LIMIT, type DirectorySearch, type SessionSummary } from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatTime } from "@/lib/format"

export interface DayGroup {
  /** 北京时间日期 YYYY-MM-DD。 */
  day: string
  sessions: SessionSummary[]
}

/** 按北京时间的开播日期分组，日期新的在前；同一天保持后端给的「最新开播在前」顺序。 */
export function groupSessionsByDay(sessions: readonly SessionSummary[]): DayGroup[] {
  const byDay = new Map<string, SessionSummary[]>()
  for (const session of sessions) {
    const day = formatDay(session.live_start_ms)
    const group = byDay.get(day)
    if (group) group.push(session)
    else byDay.set(day, [session])
  }
  return [...byDay]
    .sort(([earlier], [later]) => later.localeCompare(earlier))
    .map(([day, list]) => ({ day, sessions: list }))
}

/** 关键词写进 URL 之前的形态：去掉首尾空白，空串表示「不按主播筛选」。 */
export function normalizeKeyword(value: string): string | undefined {
  return value.trim() || undefined
}

export function hasFilters(filters: DirectorySearch): boolean {
  return Boolean(filters.streamer || filters.date)
}

/** 标题缺失或只有空白时的占位，不让这一行出现一个空标题。 */
export function sessionTitle(session: SessionSummary): string {
  return session.title.trim() || "未填写标题的直播"
}

export type SessionWhen =
  /** 录制中：结束位置只是「录到这里」，不是下播时间。 */
  | { kind: "live"; startMs: number; untilMs: number }
  /** 已结束：有 B 站给的下播时间。 */
  | { kind: "ended"; startMs: number; endMs: number; endDay: "same" | "next" | "other" }
  /** 已结束但没采到下播时间：只给开播时间，不拿别的时间冒充。 */
  | { kind: "start"; startMs: number }

function daysBetween(fromMs: number, toMs: number): number {
  const from = Date.parse(`${formatDay(fromMs)}T00:00:00Z`)
  const to = Date.parse(`${formatDay(toMs)}T00:00:00Z`)
  return Math.round((to - from) / 86_400_000)
}

export function sessionWhen(session: SessionSummary): SessionWhen {
  const startMs = session.live_start_ms
  if (!session.ended) {
    return { kind: "live", startMs, untilMs: Math.max(session.observed_until_ms, startMs) }
  }
  const endMs = session.live_end_ms
  // 下播时间早于开播时间是坏数据，宁可只显示开播时间
  if (endMs === null || endMs < startMs) return { kind: "start", startMs }
  const gap = daysBetween(startMs, endMs)
  return { kind: "ended", startMs, endMs, endDay: gap === 0 ? "same" : gap === 1 ? "next" : "other" }
}

/** 时间段的人读形式，和界面上的写法一致，供测试与无障碍文案使用。 */
export function describeSessionWhen(session: SessionSummary): string {
  const when = sessionWhen(session)
  const clock = (ms: number) => formatTime(ms, false)
  switch (when.kind) {
    case "live":
      return `${clock(when.startMs)} → 记录至 ${clock(when.untilMs)}`
    case "start":
      return `${clock(when.startMs)} 开播`
    case "ended":
      if (when.endDay === "same") return `${clock(when.startMs)} → ${clock(when.endMs)}`
      if (when.endDay === "next") return `${clock(when.startMs)} → 次日 ${clock(when.endMs)}`
      return `${formatDayLabel(formatDay(when.startMs))} ${clock(when.startMs)} → ${formatDayLabel(formatDay(when.endMs))} ${clock(when.endMs)}`
  }
}

/** 次要数据：事件数始终显示；观看和点赞只有真的采到了才显示——null 是「没采到」，不是 0。 */
export function sessionMetrics(session: SessionSummary): string[] {
  const metrics = [`${formatCount(session.event_count)} 条事件`]
  if (session.watched !== null) metrics.push(`观看 ${formatCount(session.watched)}`)
  if (session.likes !== null) metrics.push(`点赞 ${formatCount(session.likes)}`)
  return metrics
}

export function isAtListLimit(sessions: readonly SessionSummary[]): boolean {
  // 后端没有总数：拿到上限就意味着更早的可能还有
  return sessions.length >= SESSION_LIST_LIMIT
}

export function describeEmpty(filters: DirectorySearch): string {
  if (!hasFilters(filters)) {
    return "有主播开播并且被录下来之后，这里会按开播日期列出每一场。"
  }
  const conditions: string[] = []
  if (filters.streamer) conditions.push(`名字里带「${filters.streamer}」`)
  if (filters.date) conditions.push(`开播日期是 ${formatDayLabel(filters.date)}（${filters.date}）`)
  return `没有找到${conditions.join("、")}的场次。可以换个条件再试，或者清除筛选查看全部。`
}

/** 列表取不到时按原因说明：发生了什么、能做什么。服务不可用的那几种单独措辞，重试是有意义的。 */
export function describeListError(error: ApiError): { title: string; description: string } {
  switch (error.kind) {
    case "network":
      return {
        title: "连不上归档服务",
        description: "请检查网络连接。网络恢复之后重试即可。",
      }
    case "http":
      if (error.status === 502 || error.status === 503 || error.status === 504) {
        return {
          title: "归档服务暂时不可用",
          description: `服务返回了 HTTP ${error.status}，可能正在重启或负载过高。稍后重试通常就能恢复。`,
        }
      }
      return {
        title: "归档服务出了点问题",
        description: `服务返回了 HTTP ${error.status}。可以稍后重试；如果一直出现，就是服务端的问题，不是你的操作造成的。`,
      }
    case "invalid":
      return {
        title: "筛选条件没有被接受",
        description: `归档服务判定这次请求的参数无效（HTTP ${error.status}）。清除筛选后再试一次；如果仍然出现，说明网址里的参数需要更新。`,
      }
    case "missing":
      return {
        title: "归档接口不在了",
        description: `归档服务对列表请求返回了 HTTP ${error.status}。它可能正在升级，稍后重试。`,
      }
    case "parse":
      return {
        title: "归档数据读不懂",
        description: `归档服务返回的数据和预期的格式对不上（HTTP ${error.status}），多半是服务正在升级。稍后重试；如果持续出现，说明网页和服务的版本不一致。`,
      }
  }
}
