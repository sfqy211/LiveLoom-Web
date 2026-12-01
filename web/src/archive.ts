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

export interface Interval {
  start_ms: number
  end_ms: number
}

interface ArchiveEvent {
  message_id: string
  event_ts_ms: number
  kind: "danmaku" | "subtitle"
  text: string
}

export interface SessionDetail extends Session {
  coverage: Interval[]
  gaps: Interval[]
  events: ArchiveEvent[]
}

export const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i
const dayFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" })
const timeFormat = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit" })
export const day = (ms: number) => dayFormat.format(ms)
export const time = (ms: number) => timeFormat.format(ms)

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

function isInterval(value: unknown): value is Interval {
  return record(value) && timestamp(value.start_ms) && timestamp(value.end_ms) && value.end_ms >= value.start_ms
}

function isEvent(value: unknown): value is ArchiveEvent {
  return record(value) && typeof value.message_id === "string" && typeof value.text === "string"
    && timestamp(value.event_ts_ms) && (value.kind === "danmaku" || value.kind === "subtitle")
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
    || !Array.isArray(value.coverage) || !value.coverage.every(isInterval)
    || !Array.isArray(value.gaps) || !value.gaps.every(isInterval)
    || !Array.isArray(value.events) || !value.events.every(isEvent)) throw new Error("Invalid session")
  return {
    ...value,
    coverage: value.coverage,
    gaps: value.gaps,
    events: value.events.sort((a, b) => a.event_ts_ms - b.event_ts_ms || a.message_id.localeCompare(b.message_id)),
  }
}
