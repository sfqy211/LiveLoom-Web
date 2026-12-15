/**
 * 首页统计与主播名录的测试夹具。数字是编造的，但形状和真实接口一致：
 * 24 个一小时的桶、累计数字、每位主播的最近一场摘要。
 */
import type {
  Overview,
  StreamerProfileResponse,
  StreamerSummary,
  StreamerTaxonomy,
} from "@/lib/api"
import { beijingMs, sessions } from "./api-sessions"

export const OVERVIEW_HOUR_MS = 3_600_000

/** 24 个小时桶，最后一个小时的结尾锚在给定时刻。 */
export function overviewWindowEndingAt(endMs: number, eventsPerHour: readonly number[] = []): Overview {
  const hours = 24
  const start = endMs - hours * OVERVIEW_HOUR_MS
  const buckets = Array.from({ length: hours }, (_, index) => {
    const events = eventsPerHour[index] ?? 0
    return {
      at_ms: start + index * OVERVIEW_HOUR_MS,
      events,
      // 四种事件按大致比例拆分，保证曲线之间有可见差异
      entries: Math.round(events * 0.5),
      chats: Math.round(events * 0.35),
      gifts: Math.round(events * 0.1),
      // 有事件的小时才给在线人数，其余小时为 null（和真实数据的口径一致）
      online_avg: events > 0 ? events * 8 : null,
      active_sessions: events > 0 ? 1 : 0,
    }
  })
  const events = buckets.reduce((sum, bucket) => sum + bucket.events, 0)
  const peak = buckets.reduce<(typeof buckets)[number] | undefined>(
    (best, bucket) => (bucket.events > (best?.events ?? 0) ? bucket : best),
    undefined,
  )
  return {
    totals: {
      sessions: sessions.length,
      streamers: 6,
      events: 1057,
      chats: 1358,
      watched: 668_709,
      likes: 1_622_424,
      live_sessions: 1,
      live_streamers: 1,
      watched_sessions: sessions.length,
      first_live_start_ms: beijingMs("2025-12-31", "23:12:35"),
    },
    window: {
      range: "24h",
      bucket_ms: OVERVIEW_HOUR_MS,
      hours,
      start_ms: start,
      end_ms: endMs,
      events,
      previous_events: events > 0 ? Math.max(1, Math.round(events * 0.8)) : 0,
      peak: peak && peak.events > 0 ? peak : null,
      buckets,
    },
  }
}

/** 默认的首页统计：窗口在 12-13 22:00 结束，晚上八点到十点是高峰。 */
export function overviewFixture(): Overview {
  const end = beijingMs("2026-12-13", "22:00:00")
  const eventsPerHour = [
    120, 80, 40, 20, 10, 5, 8, 20, 60, 140, 220, 260, 240, 300, 380, 420, 460, 520, 640, 880, 1200,
    1420, 980, 640,
  ]
  return overviewWindowEndingAt(end, eventsPerHour)
}

export const STREAMERS: StreamerSummary[] = [
  {
    streamer_uid: "433351",
    streamer_name: "夜航星",
    room_id: "5050",
    title: "周末歌回：点歌、聊天，还有没写完的编曲",
    session_count: 42,
    event_count: 51_234,
    first_live_start_ms: beijingMs("2024-01-06", "20:00:00"),
    last_live_start_ms: beijingMs("2026-12-13", "18:47:06"),
    live: false,
    org: "夜航社",
    division: "歌势",
    avatar_url: "https://i0.hdslb.com/bfs/face/night.jpg",
    cover_url: "https://i0.hdslb.com/bfs/live/cover-night.jpg",
    latest_live_start_ms: beijingMs("2026-12-13", "18:47:06"),
    live_elapsed_ms: 2 * 3_600_000,
    online_peak: 9407,
    watched: 45997,
  },
  {
    streamer_uid: "3546687211572101",
    streamer_name: "赛事频道",
    room_id: "1883358196",
    title: "FURIA vs NaVi",
    session_count: 128,
    event_count: 903_442,
    first_live_start_ms: beijingMs("2023-05-01", "10:00:00"),
    last_live_start_ms: beijingMs("2026-12-13", "12:45:36"),
    live: true,
    org: "赛事组",
    division: "电竞",
    avatar_url: null,
    cover_url: null,
    latest_live_start_ms: beijingMs("2026-12-13", "12:45:36"),
    live_elapsed_ms: 3 * 3_600_000,
    online_peak: 617_409,
    watched: null,
  },
  {
    streamer_uid: "3706942363011152",
    streamer_name: "小梦不睡觉",
    room_id: "1819686881",
    title: "打AI试试看？",
    session_count: 7,
    event_count: 1_024,
    first_live_start_ms: beijingMs("2026-06-01", "06:00:00"),
    last_live_start_ms: beijingMs("2026-12-13", "06:36:52"),
    live: false,
    // 未分类，但有自己的分区
    org: null,
    division: "杂谈",
    avatar_url: null,
    cover_url: null,
    latest_live_start_ms: beijingMs("2026-12-13", "06:36:52"),
    live_elapsed_ms: null,
    online_peak: null,
    watched: 4626,
  },
]

/** 某位主播的详情夹具：365 天窗口里挑几天有直播，其余日子留空。 */
export function streamerProfileFixture(
  streamer: StreamerSummary = STREAMERS[0],
  days = 365,
): StreamerProfileResponse {
  const endDay = "2026-12-13"
  const end = Date.parse(`${endDay}T00:00:00Z`)
  const start = new Date(end - (days - 1) * 86_400_000).toISOString().slice(0, 10)
  // 在窗口里挑几天：最后一天、前一天、十天前、三十天前
  const offsets = [0, 1, 10, 30].filter((offset) => offset < days)
  const activity = offsets
    .map((offset) => ({
      day: new Date(end - offset * 86_400_000).toISOString().slice(0, 10),
      sessions: offset === 0 ? 2 : 1,
      events: 341,
      watched: 45997,
    }))
    .sort((a, b) => a.day.localeCompare(b.day))

  return {
    streamer: {
      streamer_uid: streamer.streamer_uid,
      streamer_name: streamer.streamer_name,
      room_id: streamer.room_id,
      title: streamer.title,
      session_count: streamer.session_count,
      event_count: streamer.event_count,
      watched: 1_234_567,
      likes: 89_012,
      first_live_start_ms: streamer.first_live_start_ms,
      last_live_start_ms: streamer.last_live_start_ms,
      live: streamer.live,
      org: streamer.org,
      division: streamer.division,
      avatar_url: streamer.avatar_url,
    },
    days,
    start_day: start,
    end_day: endDay,
    activity,
  }
}

/** 名录里的社团与分区汇总，和 STREAMERS 的归属一致。 */
export function taxonomyFixture(): StreamerTaxonomy {
  return {
    orgs: [
      { name: "夜航社", divisions: ["歌势"], streamers: 1 },
      { name: "赛事组", divisions: ["电竞"], streamers: 1 },
    ],
    unclassified: 1,
  }
}
