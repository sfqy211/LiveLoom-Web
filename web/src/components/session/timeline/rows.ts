/**
 * 时间线的数据部分：纯函数，不碰 DOM 和 React。
 * 行的顺序、日期分隔、去重都在这里定，组件只负责把行摆出来。
 */
import { ARCHIVE_TIME_ZONE, formatArchiveDay } from "@danmaku-kit/ui/display"
import type { DanmakuEventType } from "@danmaku-kit/ui/events"
import type { DanmakuMessage } from "@danmaku-kit/ui/types"

export type TimelineRow =
  | { kind: "day"; key: string; day: string; label: string }
  | { kind: "event"; key: string; event: DanmakuMessage }

/** 日期用 kit 的固定时区格式化，星期自己补上——kit 只给了年月日。 */
const WEEKDAY = new Intl.DateTimeFormat("zh-CN", { timeZone: ARCHIVE_TIME_ZONE, weekday: "short" })

/** 归档里代表场次边界的三种事件，在时间线上画成居中的标记而不是一条消息。 */
const SYSTEM_MARKER_LABELS: Partial<Record<DanmakuEventType, string>> = {
  live: "开播",
  preparing: "下播",
  liveCutoff: "直播被切断",
}

/** 切断事件在服务端没给原因时用的占位文案，和这一样的就不重复显示了。 */
const CUTOFF_DEFAULT_CONTENT = "直播被切断"

/** 是场次边界事件时返回标记文案，否则返回 null（按普通消息渲染）。 */
export function systemMarkerLabel(type: DanmakuEventType): string | null {
  return SYSTEM_MARKER_LABELS[type] ?? null
}

/**
 * 标记行里跟在文案后面的补充说明。目前只有「直播被切断」带得上：它的正文是 B 站给的违规原因，
 * 丢掉可惜；开播 / 下播的正文只是「开播了」「下播了」，和文案重复，不显示。
 */
export function systemMarkerDetail(event: DanmakuMessage): string | null {
  if (event.type !== "liveCutoff") return null
  const content = event.content.trim()
  return content && content !== CUTOFF_DEFAULT_CONTENT ? content : null
}

function toMilliseconds(timestamp: number): number {
  // 时间戳非法时退回纪元：Intl 遇到 NaN 会直接抛错，一条坏数据不该让整条时间线白屏。
  return Number.isFinite(timestamp) ? timestamp * 1000 : 0
}

function dayLabel(ms: number): string {
  return `${formatArchiveDay(ms)} ${WEEKDAY.format(ms)}`
}

/**
 * 接口保证升序，这里仍然校验一遍：翻页拼接或刷新时只要乱了一条，日期分隔就会切得到处都是。
 * Array.prototype.sort 是稳定排序，同一秒内的事件保持接口给的顺序。
 */
function orderByTime(events: DanmakuMessage[]): DanmakuMessage[] {
  for (let index = 1; index < events.length; index += 1) {
    if (events[index - 1].timestamp > events[index].timestamp) {
      return [...events].sort((a, b) => a.timestamp - b.timestamp)
    }
  }
  return events
}

/**
 * 把事件排成时间线的行。
 *
 * - 跨过北京时间零点时在前面插一行日期分隔；第一天的开头也有一行，读的人不用回头查头部。
 * - 按事件 id 去重，保留首次出现的那条。id 为空的事件没法判断重复，照常保留。
 */
export function buildTimelineRows(events: DanmakuMessage[]): TimelineRow[] {
  const rows: TimelineRow[] = []
  const seen = new Set<string>()
  let day: string | null = null

  for (const event of orderByTime(events)) {
    if (event.id) {
      if (seen.has(event.id)) continue
      seen.add(event.id)
    }

    const ms = toMilliseconds(event.timestamp)
    const eventDay = formatArchiveDay(ms)
    if (eventDay !== day) {
      day = eventDay
      rows.push({ kind: "day", key: `day:${eventDay}`, day: eventDay, label: dayLabel(ms) })
    }
    rows.push({
      kind: "event",
      key: event.id ? `event:${event.id}` : `row:${rows.length}`,
      event,
    })
  }

  return rows
}
