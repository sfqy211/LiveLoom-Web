import { formatArchiveDay, formatArchiveTime } from "@danmaku-kit/ui/display"
import { isDanmakuEventType } from "@danmaku-kit/ui/events"
import type { DanmakuMessage } from "@danmaku-kit/ui/types"

export interface Session {
  session_id: string
  streamer_uid: string | number
  room_id: string | number
  streamer_name: string
  title: string
  live_start_ms: number
  observed_until_ms: number
  event_count: number
}

export interface SessionDetail extends Session {
  /**
   * 归档事件就是共享内核的 `DanmakuEvent`：与客户端 `danmaku-received`
   * 收到的是同一个对象，字段名与时间单位（`timestamp` 为 Unix 秒）完全一致。
   */
  events: DanmakuMessage[]
}

export const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
// 归档时间固定按北京时间展示，与观众本地时区无关；规则由共享包提供，
// 保证网页、Recorder 与客户端看到同一天的同一时刻。
export const day = formatArchiveDay
export const time = formatArchiveTime

/** 共享事件的秒级时间 → 归档用的毫秒，供日期分组与排序。 */
export const eventMillis = (event: DanmakuMessage) => event.timestamp * 1000

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null
const timestamp = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= 8.64e15
const identifier = (value: unknown) => typeof value === "string" || typeof value === "number" && Number.isSafeInteger(value)

function isSession(value: unknown): value is Session {
  return record(value) && typeof value.session_id === "string" && uuidPattern.test(value.session_id)
    && identifier(value.streamer_uid) && identifier(value.room_id)
    && typeof value.streamer_name === "string" && typeof value.title === "string"
    && timestamp(value.live_start_ms) && timestamp(value.observed_until_ms) && value.observed_until_ms >= value.live_start_ms
    && typeof value.event_count === "number" && Number.isSafeInteger(value.event_count) && value.event_count >= 0
}

/** 只校验归档真正依赖的字段；其余字段原样透传给共享组件。 */
function isEvent(value: unknown): value is DanmakuMessage {
  return record(value) && typeof value.id === "string" && typeof value.content === "string"
    && typeof value.username === "string" && typeof value.roomId === "number"
    && typeof value.timestamp === "number" && Number.isSafeInteger(value.timestamp) && value.timestamp > 0
    && isDanmakuEventType(value.type)
}

export class MissingSession extends Error {}

async function request(path: string, signal: AbortSignal, detail = false): Promise<unknown> {
  const response = await fetch(new URL("archive/" + path, document.baseURI), { cache: "no-store", signal })
  if (detail && (response.status === 404 || response.status === 410)) throw new MissingSession()
  if (!response.ok) throw new Error("Archive request failed")
  return response.json()
}

export async function loadIndex(signal: AbortSignal): Promise<Session[]> {
  const value = await request("index.json", signal)
  if (!record(value) || !Array.isArray(value.sessions) || !value.sessions.every(isSession)) throw new Error("Invalid archive index")
  return value.sessions.sort((a, b) => b.live_start_ms - a.live_start_ms || a.session_id.localeCompare(b.session_id))
}

export async function loadDetail(id: string, signal: AbortSignal): Promise<SessionDetail> {
  const value = await request("sessions/" + id + ".json", signal, true)
  if (!record(value) || !isSession(value) || value.session_id !== id
    || !Array.isArray(value.events) || !value.events.every(isEvent)) throw new Error("Invalid session")
  return {
    ...value,
    events: value.events.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id)),
  }
}
