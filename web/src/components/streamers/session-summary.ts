/**
 * 场次摘要的展示规则：标题兜底与时间区间。
 *
 * 这些原本住在公开的场次目录里；目录页撤掉之后只有主播详情在用，
 * 所以挪到这里，保持和 SessionCard 同一层。
 */
import type { SessionSummary } from "@/lib/api"
import { formatDay } from "@/lib/format"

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
