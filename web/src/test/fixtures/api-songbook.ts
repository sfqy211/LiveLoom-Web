/**
 * 歌单 / 日程 / 曲库接口的测试夹具。形状照着接口契约抄写，主播与场次沿用 api-sessions 里的编造值。
 * 时间一律用北京时间字面量换算，断言不依赖运行测试的机器时区。
 */
import type {
  Identification,
  LibrarySongAdmin,
  LookupResponse,
  RescanResult,
  ReviewItem,
  SongbookCalendarResponse,
  SongbookOccurrence,
  SongbookSessionSongsResponse,
  SongbookSongSummary,
  SongbookStats,
} from "@/lib/api"
import { beijingMs, sessionId, sessions } from "./api-sessions"

/** 曲库条目的 ID：格式合法的 UUID v4。 */
export function librarySongId(n: number): string {
  return `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
}

/** 一段演唱的 song_id：格式合法的 UUID v4，操作对象。 */
export function songId(n: number): string {
  return `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`
}

/** 六种可信状态各一份。 */
export const IDENTIFICATIONS: Record<Identification["status"], Identification> = {
  pending: { status: "pending", library_song_id: null, title: null, artist: null, score: 0 },
  auto: { status: "auto", library_song_id: librarySongId(1), title: "夜曲", artist: "周杰伦", score: 0.93 },
  confirmed: { status: "confirmed", library_song_id: librarySongId(1), title: "夜曲", artist: "周杰伦", score: 1 },
  review: { status: "review", library_song_id: librarySongId(2), title: "晴天", artist: "周杰伦", score: 0.61 },
  none: { status: "none", library_song_id: null, title: null, artist: null, score: 0.18 },
  rejected: { status: "rejected", library_song_id: null, title: null, artist: null, score: 0 },
}

/** 没有任何候选的待确认：三个字段全为 null。 */
export const REVIEW_WITHOUT_CANDIDATE: Identification = {
  status: "review", library_song_id: null, title: null, artist: null, score: 0,
}

/** 这位主播的歌手录：三首。 */
export const SONGS: SongbookSongSummary[] = [
  {
    library_song_id: librarySongId(1), title: "夜曲", artist: "周杰伦", language: "zh",
    sing_count: 12, session_count: 5,
    first_sung_at_ms: beijingMs("2026-11-20", "20:01:00"), last_sung_at_ms: beijingMs("2026-12-13", "19:29:17"),
    streamers: [{ streamer_uid: "433351", streamer_name: "夜航星", sing_count: 12 }],
  },
  {
    library_song_id: librarySongId(2), title: "晴天", artist: "周杰伦", language: "zh",
    sing_count: 3, session_count: 2,
    first_sung_at_ms: beijingMs("2026-12-06", "21:10:00"), last_sung_at_ms: beijingMs("2026-12-13", "19:47:06"),
    streamers: [{ streamer_uid: "433351", streamer_name: "夜航星", sing_count: 3 }],
  },
  {
    // 没有归类的语种
    library_song_id: librarySongId(3), title: "Lemon", artist: "米津玄師", language: null,
    sing_count: 1, session_count: 1,
    first_sung_at_ms: beijingMs("2026-12-13", "19:57:06"), last_sung_at_ms: beijingMs("2026-12-13", "19:57:06"),
    streamers: [{ streamer_uid: "433351", streamer_name: "夜航星", sing_count: 1 }],
  },
]

/** 同一位主播的另一场（歌单明细与日历用）。 */
export const SECOND_SESSION = {
  session_id: sessionId(101),
  streamer_uid: "433351",
  streamer_name: "夜航星",
  room_id: "5050",
  title: "周三杂谈",
  live_start_ms: beijingMs("2026-12-06", "20:00:00"),
  live_end_ms: beijingMs("2026-12-06", "22:30:00"),
  cover_url: null,
}

const FIRST_START = sessions[0].live_start_ms

/** 《夜曲》在哪些场唱过：按直播时间降序、start_ms 升序。start_ms 是绝对时刻（和场次详情的口径一致）。 */
export const OCCURRENCES: SongbookOccurrence[] = [
  {
    session_id: sessionId(1), streamer_uid: "433351", streamer_name: "夜航星",
    session_title: sessions[0].title, live_start_ms: FIRST_START,
    start_ms: FIRST_START + 42 * 60_000 + 17_000, end_ms: FIRST_START + 46 * 60_000,
    status: "confirmed", score: 1,
  },
  {
    session_id: SECOND_SESSION.session_id, streamer_uid: "433351", streamer_name: "夜航星",
    session_title: SECOND_SESSION.title, live_start_ms: SECOND_SESSION.live_start_ms,
    start_ms: SECOND_SESSION.live_start_ms + 70 * 60_000, end_ms: SECOND_SESSION.live_start_ms + 74 * 60_000,
    status: "auto", score: 0.93,
  },
]

/** 2026-12 的日程：12-06 一场没有演唱，12-13 一场唱了三首。 */
export function calendarFixture(month = "2026-12", truncated = false): SongbookCalendarResponse {
  return {
    month,
    truncated,
    days: [
      {
        date: "2026-12-06",
        sessions: [{ ...SECOND_SESSION, song_count: 0, identified_count: 0 }],
      },
      {
        date: "2026-12-13",
        sessions: [{
          session_id: sessionId(1), streamer_uid: "433351", streamer_name: "夜航星", room_id: "5050",
          title: sessions[0].title, live_start_ms: FIRST_START, live_end_ms: sessions[0].live_end_ms,
          cover_url: "https://i0.hdslb.com/bfs/live/cover-night.jpg", song_count: 3, identified_count: 2,
        }],
      },
    ],
  }
}

/** 12-13 那一场的演唱清单。故意不按开始时间排，页面要自己排序。 */
export function sessionSongsFixture(): SongbookSessionSongsResponse {
  const start = FIRST_START
  return {
    session: {
      session_id: sessionId(1), streamer_uid: "433351", streamer_name: "夜航星", room_id: "5050",
      title: sessions[0].title, live_start_ms: start, live_end_ms: sessions[0].live_end_ms,
      cover_url: "https://i0.hdslb.com/bfs/live/cover-night.jpg",
    },
    songs: [
      {
        start_ms: start + 70 * 60_000, end_ms: start + 74 * 60_000, singing_ms: 215_000,
        performance_type: "live_original", needs_review: false, announced_title: "一首新歌",
        source_count: 1, identification: IDENTIFICATIONS.none,
      },
      {
        start_ms: start + 42 * 60_000 + 17_000, end_ms: start + 46 * 60_000, singing_ms: 220_000,
        performance_type: "live_cover", needs_review: false, announced_title: "夜曲",
        source_count: 1, identification: IDENTIFICATIONS.auto,
      },
      {
        start_ms: start + 60 * 60_000, end_ms: start + 64 * 60_000, singing_ms: 210_000,
        performance_type: "sing_along", needs_review: true, announced_title: null,
        source_count: 2, identification: IDENTIFICATIONS.review,
      },
    ],
  }
}

export function statsFixture(): SongbookStats {
  return {
    library_count: 128, disabled_count: 4, pending_count: 12, auto_count: 340, confirmed_count: 56,
    review_count: 23, none_count: 19, rejected_count: 7, library_revision: 17, worker_enabled: true,
  }
}

const LYRICS = "[00:12.00]一群嗜血的蚂蚁 被腐肉所吸引\n[00:17.00]我面无表情 看孤独的风景"

/** 曲库里的两首：一首来自 LRCLIB，一首手工录入且已停用。 */
export function librarySongsFixture(): LibrarySongAdmin[] {
  return [
    {
      library_song_id: librarySongId(1), title: "夜曲", artist: "周杰伦", aliases: ["夜曲（Live）", "Ye Qu"],
      language: "zh", lyrics: LYRICS, lyrics_preview: LYRICS.slice(0, 120), source: "lrclib",
      source_key: "lrclib:8123", disabled: false,
      match_counts: { auto: 10, confirmed: 2, review: 0, total: 12 },
      created_at_ms: beijingMs("2026-11-01", "10:00:00"), updated_at_ms: beijingMs("2026-12-10", "12:30:00"),
    },
    {
      library_song_id: librarySongId(2), title: "晴天", artist: "周杰伦", aliases: [],
      language: "zh", lyrics: LYRICS, lyrics_preview: LYRICS.slice(0, 120), source: "manual",
      source_key: null, disabled: true,
      match_counts: { auto: 0, confirmed: 1, review: 2, total: 3 },
      created_at_ms: beijingMs("2026-10-01", "09:00:00"), updated_at_ms: beijingMs("2026-12-11", "08:00:00"),
    },
  ]
}

/** 在线歌词源的两个候选。 */
export function lookupFixture(): LookupResponse {
  return {
    provider: "lrclib",
    candidates: [
      { title: "夜曲", artist: "周杰伦", album: "十一月的萧邦", language: "zh", source_key: "lrclib:8123", lyrics: LYRICS },
      { title: "夜曲 (Live)", artist: "周杰伦", album: "2007 世界巡回演唱会", language: "zh", source_key: "lrclib:8124", lyrics: "[00:01.00]夜曲（现场版）" },
    ],
  }
}

/** 待确认的一条：两个候选，最高分的和识别结果一致。 */
export function reviewItemsFixture(): ReviewItem[] {
  const start = FIRST_START + 60 * 60_000
  return [
    {
      song_id: songId(1), song_ids: [songId(1), songId(2)], session_id: sessionId(1),
      streamer_uid: "433351", streamer_name: "夜航星", session_title: sessions[0].title,
      live_start_ms: FIRST_START, start_ms: start, end_ms: start + 4 * 60_000, singing_ms: 210_000,
      performance_type: "live_cover", announced_title: null, needs_review: true, source_count: 2,
      identification: IDENTIFICATIONS.review,
      candidates: [
        { library_song_id: librarySongId(2), title: "晴天", artist: "周杰伦", score: 0.61 },
        { library_song_id: librarySongId(1), title: "夜曲", artist: "周杰伦", score: 0.42 },
      ],
      asr_text: "故事的小黄花 从出生那年就飘着", asr_chars: 14,
    },
  ]
}

export const rescanFixture = (): RescanResult => ({ queued: 120, processed: 120, remaining: 0 })
