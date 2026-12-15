/**
 * 场次接口的测试夹具。结构照着真实接口的样本抄写，主播、房间、链接全部换成编造的值。
 * 时间一律用北京时间字面量换算，断言不依赖运行测试的机器时区。
 */
import type { SessionDetail, SessionSummary } from "@/lib/api"

/** 北京时间的某个时刻 → Unix 毫秒。 */
export function beijingMs(day: string, time: string): number {
  return Date.parse(`${day}T${time}+08:00`)
}

/** 归档里的场次 ID 是 UUID v5：由主播 UID 与开播时间派生。这里生成格式合法的 v5 形态。 */
export function sessionId(n: number): string {
  return `00000000-0000-5000-8000-${String(n).padStart(12, "0")}`
}

/** 后端查不到的场次（格式合法，用于触发 404）。 */
export const UNKNOWN_SESSION_ID = "ffffffff-ffff-5fff-8fff-ffffffffffff"

export const SUPER_LONG_TITLE =
  "【12月13日的歌回】凌晨也在！新歌首唱加旧曲重编，顺便聊聊这一年做音乐踩过的坑，以及为什么第三张专辑拖到现在还没发——顺便试试新买的麦克风和声卡，音质应该会比上周好很多，欢迎点歌，欢迎来聊，欢迎睡觉"

export const sessions: SessionSummary[] = [
  {
    session_id: sessionId(1),
    streamer_uid: "433351",
    room_id: "5050",
    streamer_name: "夜航星",
    title: "周末歌回：点歌、聊天，还有没写完的编曲",
    live_start_ms: beijingMs("2026-12-13", "18:47:06"),
    observed_until_ms: beijingMs("2026-12-13", "20:38:48") + 1,
    ended: true,
    live_end_ms: beijingMs("2026-12-13", "20:38:48"),
    end_source: "preparing_send_time",
    watched: 45997,
    likes: 44106,
    cover_url: "https://i0.hdslb.com/bfs/live/cover-night.jpg",
    event_count: 341,
  },
  {
    // 录制中的一场：没有下播时间，观看和点赞仍在增长
    session_id: sessionId(2),
    streamer_uid: "3546687211572101",
    room_id: "1883358196",
    streamer_name: "赛事频道",
    title: "FURIA vs NaVi",
    live_start_ms: beijingMs("2026-12-13", "12:45:36"),
    observed_until_ms: beijingMs("2026-12-13", "21:18:48") + 1,
    ended: false,
    live_end_ms: null,
    end_source: null,
    watched: 617409,
    likes: 1457113,
    cover_url: null,
    event_count: 793,
  },
  {
    // 点赞是真实的 0，不是「没采到」
    session_id: sessionId(3),
    streamer_uid: "3706942363011152",
    room_id: "1819686881",
    streamer_name: "小梦不睡觉",
    title: "打AI试试看？",
    live_start_ms: beijingMs("2026-12-13", "06:36:52"),
    observed_until_ms: beijingMs("2026-12-13", "13:10:08") + 1,
    ended: true,
    live_end_ms: beijingMs("2026-12-13", "13:10:08"),
    end_source: "cutoff",
    watched: 4626,
    likes: 0,
    cover_url: null,
    event_count: 35,
  },
  {
    // 观看有值、点赞没采到
    session_id: sessionId(4),
    streamer_uid: "3546966470429167",
    room_id: "1929352987",
    streamer_name: "胡萝卜殿下",
    title: "纯硬 实力",
    live_start_ms: beijingMs("2026-12-13", "03:30:33"),
    observed_until_ms: beijingMs("2026-12-13", "04:27:40") + 1,
    ended: true,
    live_end_ms: beijingMs("2026-12-13", "04:27:40"),
    end_source: "preparing_send_time",
    watched: 248,
    likes: null,
    cover_url: null,
    event_count: 4,
  },
  {
    // 观看和点赞都没采到；标题长到要截断
    session_id: sessionId(5),
    streamer_uid: "1789460279",
    room_id: "30655190",
    streamer_name: "弥月",
    title: SUPER_LONG_TITLE,
    live_start_ms: beijingMs("2026-12-13", "00:06:27"),
    observed_until_ms: beijingMs("2026-12-13", "03:24:14") + 1,
    ended: true,
    live_end_ms: beijingMs("2026-12-13", "03:24:14"),
    end_source: "preparing_send_time",
    watched: null,
    likes: null,
    cover_url: null,
    event_count: 865,
  },
  {
    session_id: sessionId(6),
    streamer_uid: "687169437",
    room_id: "1819198003",
    streamer_name: "小椰子",
    title: "小叶子全职带粉",
    live_start_ms: beijingMs("2026-12-12", "22:04:27"),
    observed_until_ms: beijingMs("2026-12-13", "11:16:16") + 1,
    ended: true,
    live_end_ms: beijingMs("2026-12-13", "11:16:16"),
    end_source: "preparing_send_time",
    watched: 2163,
    likes: 129,
    cover_url: null,
    event_count: 6,
  },
  {
    // 跨年的一场：不是今年，日期标签要带年份
    session_id: sessionId(7),
    streamer_uid: "35958563",
    room_id: "527206",
    streamer_name: "老灯塔",
    title: "12.31跨年杂谈",
    live_start_ms: beijingMs("2025-12-31", "23:12:35"),
    observed_until_ms: beijingMs("2026-01-01", "01:53:16") + 1,
    ended: true,
    live_end_ms: beijingMs("2026-01-01", "01:53:16"),
    end_source: "preparing_send_time",
    watched: 512,
    likes: 47,
    cover_url: null,
    event_count: 14,
  },
]

export function sessionDetail(summary: SessionSummary = sessions[0]): SessionDetail {
  return { ...summary, event_counts: { chat: 154, gift: 3, activity: 184 } }
}

export const onlineSamples = [
  { at_ms: beijingMs("2026-12-13", "18:50:41"), online: 9407, high_energy: 9407 },
  { at_ms: beijingMs("2026-12-13", "18:50:44"), online: 9423, high_energy: 9423 },
  { at_ms: beijingMs("2026-12-13", "18:50:48"), online: 9404, high_energy: 9404 },
  { at_ms: beijingMs("2026-12-13", "18:50:51"), online: 9448, high_energy: 9448 },
]

export const roomChanges = [
  {
    seq: 1,
    title: "周末歌回",
    area: "唱见电台",
    parent_area: "电台",
    area_id: 0,
    parent_area_id: 0,
  },
  {
    // 分区信息缺失
    seq: 2,
    title: "周末歌回：点歌、聊天",
    area: null,
    parent_area: null,
    area_id: null,
    parent_area_id: null,
  },
]

/** 生成 n 场互不相同的场次，用来把列表撑到 200 条上限。 */
export function makeSessions(count: number): SessionSummary[] {
  return Array.from({ length: count }, (_, index) => ({
    ...sessions[index % sessions.length],
    session_id: sessionId(1000 + index),
    streamer_name: `主播${String(index).padStart(3, "0")}`,
    title: `第 ${index + 1} 场`,
    live_start_ms: beijingMs("2026-11-01", "20:00:00") - index * 3_600_000,
    ended: true,
  }))
}
