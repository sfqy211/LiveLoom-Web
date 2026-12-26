import { describe, expect, it } from "vitest"
import {
  wireBigEmoticonDanmaku,
  wireDanmaku,
  wireEntry,
  wireEventsOfEveryType,
  wireGift,
  wireGuard,
  wireInlineEmoticonDanmaku,
  wireSuperChat,
} from "@/test/fixtures/api-events"
import { onlineSamples, roomChanges, sessionDetail, sessions } from "@/test/fixtures/api-sessions"
import {
  IDENTIFICATIONS, librarySongsFixture, lookupFixture, OCCURRENCES, reviewItemsFixture, SONGS,
  songId, statsFixture,
} from "@/test/fixtures/api-songbook"
import {
  danmakuMessageSchema,
  eventPageSchema,
  identificationSchema,
  librarySongAdminSchema,
  lookupResponseSchema,
  onlineSamplesResponseSchema,
  rescanScopeSchema,
  reviewItemSchema,
  reviewListResponseSchema,
  reviewStatusSchema,
  roomChangesResponseSchema,
  sessionDetailSchema,
  sessionListResponseSchema,
  songbookCalendarResponseSchema,
  songbookListResponseSchema,
  songbookOccurrencesResponseSchema,
  songbookSessionSongsResponseSchema,
  songbookSongDetailSchema,
  songSortSchema,
  songbookStatsSchema,
} from "."

function parseEvent(wire: object) {
  const result = danmakuMessageSchema.safeParse(wire)
  if (!result.success) throw result.error
  return result.data
}

function firstIssuePath(wire: object) {
  const result = danmakuMessageSchema.safeParse(wire)
  if (result.success) throw new Error("这条载荷应当被拒绝")
  return result.error.issues[0].path.join(".")
}

describe("danmakuMessageSchema", () => {
  it("parses every archived event type", () => {
    for (const wire of wireEventsOfEveryType) {
      const event = parseEvent(wire)
      expect(event.id).toBe(wire.id)
      expect(event.type).toBe(wire.type)
    }
  })

  it("turns the wire's explicit nulls into the optional fields the shared type declares", () => {
    const event = parseEvent(wireEntry)

    expect(event.avatar).toBeUndefined()
    expect(event.wealthLevel).toBeUndefined()
    expect(event.price).toBeUndefined()
    expect(event.replyUsername).toBeUndefined()
    expect(event.medal).toEqual({ isLight: 1, level: 14, name: "绿冻" })
  })

  it("keeps values that look empty but are real: empty string and zero", () => {
    // 没有回复对象时后端给的是空串，不是 null
    expect(parseEvent(wireDanmaku).replyUsername).toBe("")
    expect(parseEvent(wireSuperChat).backgroundImage).toBe("")
    expect(parseEvent({ ...wireSuperChat, price: 0 }).price).toBe(0)
  })

  it("keeps the flat extra fields typed as the Rust contract declares them", () => {
    const gift = parseEvent(wireGift)
    expect(gift).toMatchObject({ giftName: "粉丝团灯牌", count: 1, price: 100 })

    const guard = parseEvent(wireGuard)
    expect(guard).toMatchObject({ duration: 300, priceNormalized: 198, toastName: "舰长", toastType: 3 })

    const superChat = parseEvent(wireSuperChat)
    expect(superChat).toMatchObject({ scId: 20964939, token: "5003E3C2", deleted: false, duration: 5 })
  })

  it("treats a missing extra field the same as an unused one", () => {
    const event = parseEvent(wireDanmaku)

    expect(event).not.toHaveProperty("coinType")
    expect(event.coinType).toBeUndefined()
    expect(event.scIds).toBeUndefined()
  })
})

describe("big emoticon options", () => {
  it("restores the camelCase keys the shared type declares", () => {
    const options = parseEvent(wireBigEmoticonDanmaku).emoticonOptions

    expect(options).toEqual({
      emoticonUnique: "official_1",
      url: "https://i0.hdslb.com/bfs/garb/0001.png",
      width: 162,
      height: 162,
      isDynamic: 1,
      bulgeDisplay: 1,
      inPlayerArea: 1,
    })
    expect(options).not.toHaveProperty("emoticon_unique")
  })

  it("treats the empty object found on plain text danmaku as no big emoticon", () => {
    expect(parseEvent(wireDanmaku).emoticonOptions).toBeUndefined()
  })

  it("passes through options that already use camelCase", () => {
    const options = { emoticonUnique: "official_1", url: "https://i0.hdslb.com/bfs/garb/0002.png", width: 20, height: 20 }

    expect(parseEvent({ ...wireDanmaku, emoticonOptions: options }).emoticonOptions).toEqual(options)
  })

  it("prefers camelCase when both spellings are present", () => {
    const options = parseEvent({
      ...wireDanmaku,
      emoticonOptions: {
        emoticonUnique: "新值",
        emoticon_unique: "旧值",
        url: "https://i0.hdslb.com/bfs/garb/0003.png",
        width: 20,
        height: 20,
      },
    }).emoticonOptions

    expect(options?.emoticonUnique).toBe("新值")
    expect(options).not.toHaveProperty("emoticon_unique")
  })

  it("drops decorative data it cannot make sense of instead of failing the whole event", () => {
    expect(parseEvent({ ...wireDanmaku, emoticonOptions: { url: "https://i0.hdslb.com/bfs/garb/0004.png" } }).emoticonOptions).toBeUndefined()
    expect(parseEvent({ ...wireDanmaku, emoticonOptions: "not an object" }).emoticonOptions).toBeUndefined()
    expect(parseEvent({ ...wireDanmaku, emoticonOptions: null }).emoticonOptions).toBeUndefined()
  })
})

describe("inline emoticons", () => {
  it("restores camelCase keys in each entry and keeps bmotes", () => {
    const event = parseEvent(wireInlineEmoticonDanmaku)

    expect(event.emots).toEqual({
      "[大哭]": {
        url: "https://i0.hdslb.com/bfs/live/0001.png",
        count: 5,
        descript: "[大哭]",
        emoji: "[大哭]",
        emoticonId: 263,
        emoticonUnique: "emoji_263",
        height: 20,
        width: 20,
      },
    })
    // bmotes 还不在共享类型里，只能按属性断言；等库声明它之后才谈得上类型安全地读取
    expect(event).toHaveProperty("bmotes", {
      "[大哭]": { height: 20, url: "https://i0.hdslb.com/bfs/live/0001.png", width: 20 },
    })
  })

  it("drops broken entries one by one, leaving the rest of the table usable", () => {
    const event = parseEvent({
      ...wireDanmaku,
      emots: {
        "[好]": { url: "https://i0.hdslb.com/bfs/live/0005.png", width: 20 },
        "[坏]": "not an object",
        "[缺]": { width: 20 },
      },
    })

    expect(Object.keys(event.emots ?? {})).toEqual(["[好]"])
  })

  it("treats null and empty tables as absent", () => {
    expect(parseEvent(wireDanmaku).emots).toBeUndefined()
    expect(parseEvent({ ...wireDanmaku, emots: {} }).emots).toEqual({})
  })
})

describe("fields the wire has but the shared type does not declare yet", () => {
  it("keeps areaId, parentAreaId and bmotes instead of stripping them", () => {
    const event = parseEvent({ ...wireDanmaku, areaId: 21, parentAreaId: null })

    // 共享类型还不认识这些键，所以按属性断言而不是直接读取
    expect(event).toHaveProperty("areaId", 21)
    expect(event).toHaveProperty("parentAreaId", undefined)
    expect(parseEvent({ ...wireDanmaku, areaId: 21 })).not.toHaveProperty("area_id")
  })

  it("strips keys nobody has declared", () => {
    const event = parseEvent({ ...wireDanmaku, someFutureField: { nested: true } })

    expect(event).not.toHaveProperty("someFutureField")
  })
})

describe("dirty events are refused", () => {
  it("refuses an event type outside the shared dictionary", () => {
    expect(firstIssuePath({ ...wireDanmaku, type: "someFutureEvent" })).toBe("type")
  })

  it("refuses a missing or mis-typed required field", () => {
    const withoutId: Record<string, unknown> = { ...wireDanmaku }
    delete withoutId.id
    expect(firstIssuePath(withoutId)).toBe("id")
    expect(firstIssuePath({ ...wireDanmaku, username: 42 })).toBe("username")
    expect(firstIssuePath({ ...wireDanmaku, isAdmin: "false" })).toBe("isAdmin")
  })

  it("refuses timestamps that are not whole seconds", () => {
    // timestamp 是 Unix 秒；线上混进毫秒值说明上游归一化坏了，宁可报错也不能画到错误的时间点上
    expect(firstIssuePath({ ...wireDanmaku, timestamp: 1797159007.5 })).toBe("timestamp")
    expect(firstIssuePath({ ...wireDanmaku, timestamp: "1797159007" })).toBe("timestamp")
  })

  it("refuses a medal with the wrong shape", () => {
    expect(firstIssuePath({ ...wireDanmaku, medal: { name: "小灯笼" } })).toBe("medal.level")
    expect(firstIssuePath({ ...wireDanmaku, medal: "小灯笼" })).toBe("medal")
  })

  it("refuses a mis-typed optional field instead of passing it through", () => {
    expect(firstIssuePath({ ...wireGift, price: "100" })).toBe("price")
    expect(firstIssuePath({ ...wireSuperChat, scIds: "20964939" })).toBe("scIds")
  })
})

describe("envelope schemas", () => {
  it("parses the session list", () => {
    expect(
      sessionListResponseSchema.parse({ sessions, total: sessions.length }).sessions,
    ).toHaveLength(sessions.length)
  })

  it("refuses a session with a non-UUID id or a string where a number belongs", () => {
    expect(sessionListResponseSchema.safeParse({ sessions: [{ ...sessions[0], session_id: "1" }] }).success).toBe(false)
    expect(
      sessionListResponseSchema.safeParse({ sessions: [{ ...sessions[0], watched: "45997" }] }).success,
    ).toBe(false)
  })

  it("parses the detail with flattened summary fields and category counts", () => {
    expect(sessionDetailSchema.parse(sessionDetail())).toEqual(sessionDetail())
    expect(sessionDetailSchema.safeParse({ ...sessions[0] }).success).toBe(false)
  })

  it("parses an event page and ignores truncated", () => {
    const page = eventPageSchema.parse({ events: [wireDanmaku], next: "1:abc", total: 1, truncated: true })

    expect(page).not.toHaveProperty("truncated")
    expect(eventPageSchema.parse({ events: [], next: null, total: 0 }).next).toBeNull()
    expect(eventPageSchema.safeParse({ events: [], next: undefined, total: 0 }).success).toBe(false)
  })

  it("parses online samples and room changes", () => {
    expect(onlineSamplesResponseSchema.parse({ session_id: sessions[0].session_id, samples: onlineSamples }).samples).toEqual(onlineSamples)
    expect(
      roomChangesResponseSchema.parse({ session_id: sessions[0].session_id, changes: roomChanges }).changes,
    ).toEqual(roomChanges)
    expect(onlineSamplesResponseSchema.safeParse({ samples: [{ at_ms: "1", online: 1, high_energy: 1 }] }).success).toBe(false)
  })
})

describe("identificationSchema", () => {
  it("解析六种可信状态，字段保持契约里的可空性", () => {
    for (const [status, value] of Object.entries(IDENTIFICATIONS)) {
      expect(identificationSchema.parse(value)).toEqual(value)
      expect(identificationSchema.parse(value).status).toBe(status)
    }
    expect(identificationSchema.parse(IDENTIFICATIONS.pending)).toEqual({
      status: "pending", library_song_id: null, title: null, artist: null, score: 0,
    })
  })

  it("拒绝契约之外的状态、非 UUID 的曲库 ID、缺字段", () => {
    expect(identificationSchema.safeParse({ ...IDENTIFICATIONS.auto, status: "maybe" }).success).toBe(false)
    expect(identificationSchema.safeParse({ ...IDENTIFICATIONS.auto, library_song_id: "123" }).success).toBe(false)
    expect(identificationSchema.safeParse({ ...IDENTIFICATIONS.auto, title: undefined }).success).toBe(false)
    expect(identificationSchema.safeParse({ ...IDENTIFICATIONS.auto, score: "0.9" }).success).toBe(false)
  })

  it("既有场次接口的 songs[] 可以带 identification；没有、为 null 或结构不对时当作没有", () => {
    const base = { start_ms: 1, end_ms: 2, singing_ms: 1, needs_review: false }
    const withSongs = (songs: object[]) => sessionDetailSchema.parse({ ...sessionDetail(), songs }).songs
    expect(withSongs([{ ...base, identification: IDENTIFICATIONS.review }])?.[0].identification)
      .toEqual(IDENTIFICATIONS.review)
    expect(withSongs([base])?.[0]).not.toHaveProperty("identification")
    expect(withSongs([{ ...base, identification: null }])?.[0].identification).toBeUndefined()
    // 后端哪天多出一种状态：整场弹幕照常可读，只是这段演唱不显示识别结果
    expect(withSongs([{ ...base, identification: { ...IDENTIFICATIONS.auto, status: "future" } }])?.[0].identification)
      .toBeUndefined()
  })
})

describe("songbook schemas", () => {
  it("解析歌单列表、单曲摘要与「在哪些场唱过」", () => {
    const list = songbookListResponseSchema.parse({ items: SONGS, next_cursor: "c2", total: 42 })
    expect(list.items).toHaveLength(3)
    expect(list.items[2].language).toBeNull()
    expect(list.next_cursor).toBe("c2")
    expect(songbookListResponseSchema.parse({ items: [], next_cursor: null, total: 0 })).toEqual({ items: [], next_cursor: null, total: 0 })
    expect(songbookListResponseSchema.safeParse({ items: [], next_cursor: undefined, total: 0 }).success).toBe(false)

    const { streamers, ...detail } = SONGS[0]
    expect(songbookSongDetailSchema.parse(detail)).toEqual(detail)
    expect(songbookSongDetailSchema.safeParse({ ...detail, streamers }).success).toBe(true)

    const occurrences = songbookOccurrencesResponseSchema.parse({ items: OCCURRENCES, next_cursor: null })
    expect(occurrences.items[0]).toMatchObject({ status: "confirmed", score: 1 })
    expect(songbookOccurrencesResponseSchema.safeParse({ items: [{ ...OCCURRENCES[0], status: "ok" }], next_cursor: null }).success).toBe(false)
  })

  it("解析日历、场次演唱清单与统计", () => {
    expect(songbookCalendarResponseSchema.parse({
      month: "2026-12", truncated: false,
      days: [{ date: "2026-12-13", sessions: [{ ...sessions[0], live_end_ms: null, cover_url: null, song_count: 7, identified_count: 5 }] }],
    }).days[0].sessions[0]).toMatchObject({ song_count: 7, identified_count: 5, live_end_ms: null })
    // 日历里的场次没有 event_count / observed_until_ms 这些摘要字段
    expect(songbookCalendarResponseSchema.safeParse({ month: "2026-12", truncated: false, days: [] }).success).toBe(true)

    const detail = songbookSessionSongsResponseSchema.parse({
      session: { ...sessions[0], live_end_ms: null, cover_url: null },
      songs: [{
        start_ms: 2531000, end_ms: 2765000, singing_ms: 2200000, performance_type: "live_cover",
        needs_review: false, announced_title: null, source_count: 1, identification: IDENTIFICATIONS.auto,
      }],
    })
    expect(detail.songs[0]).toMatchObject({ announced_title: null, identification: { title: "夜曲" } })
    expect(songbookSessionSongsResponseSchema.safeParse({
      session: { ...sessions[0], live_end_ms: null, cover_url: null },
      songs: [{ start_ms: 1, end_ms: 2, singing_ms: 1, performance_type: "live_cover", needs_review: false, announced_title: null, source_count: 1 }],
    }).success).toBe(false)

    expect(songbookStatsSchema.parse(statsFixture())).toEqual(statsFixture())
    expect(songbookStatsSchema.safeParse({ ...statsFixture(), worker_enabled: "yes" }).success).toBe(false)
  })

  it("排序枚举只认 count / recent / title", () => {
    expect(songSortSchema.options).toEqual(["count", "recent", "title"])
    expect(songSortSchema.safeParse("popular").success).toBe(false)
  })
})

describe("songbook admin schemas", () => {
  it("解析曲库列表与在线歌词源的候选", () => {
    const song = librarySongsFixture()[0]
    expect(librarySongAdminSchema.parse(song)).toEqual(song)
    expect(librarySongAdminSchema.safeParse({ ...song, source: "netease" }).success).toBe(false)
    expect(librarySongAdminSchema.safeParse({ ...song, match_counts: { total: 1 } }).success).toBe(false)

    const lookup = lookupResponseSchema.parse(lookupFixture())
    expect(lookup.candidates).toHaveLength(2)
    expect(lookup.candidates[0]).toMatchObject({ album: "十一月的萧邦", source_key: "lrclib:8123" })
    expect(lookupResponseSchema.parse({ provider: "qq", candidates: [{ title: "夜曲", artist: "周杰伦", album: null, language: null, source_key: "k:1", lyrics: "…" }] }).candidates[0].album).toBeNull()
  })

  it("解析复核列表：候选、字幕与 song_ids", () => {
    const list = reviewListResponseSchema.parse({ items: reviewItemsFixture(), next_cursor: null })
    expect(list.items[0]).toMatchObject({ song_id: songId(1), asr_chars: 14 })
    expect(list.items[0].candidates).toHaveLength(2)
    expect(reviewItemSchema.safeParse({ ...reviewItemsFixture()[0], candidates: [{ title: "夜曲", artist: "周杰伦", score: 1 }] }).success).toBe(false)
    expect(reviewStatusSchema.options).toEqual(["review", "none", "pending", "auto", "confirmed", "rejected", "any"])
  })

  it("重扫范围三选一，字段不能混", () => {
    expect(rescanScopeSchema.parse({ scope: "all" })).toEqual({ scope: "all" })
    expect(rescanScopeSchema.parse({ scope: "streamer", streamer_uid: "433351" })).toEqual({ scope: "streamer", streamer_uid: "433351" })
    expect(rescanScopeSchema.parse({ scope: "session", session_id: sessions[0].session_id })).toMatchObject({ scope: "session" })
    expect(rescanScopeSchema.safeParse({ scope: "session", streamer_uid: "433351" }).success).toBe(false)
    expect(rescanScopeSchema.safeParse({ scope: "everything" }).success).toBe(false)
  })
})
