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
  danmakuMessageSchema,
  eventPageSchema,
  onlineSamplesResponseSchema,
  roomChangesResponseSchema,
  sessionDetailSchema,
  sessionListResponseSchema,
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
