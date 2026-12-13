import type { DanmakuMessage } from "@danmaku-kit/ui"

/**
 * 测试夹具。事件形态照抄本机归档的真实响应（场次 a9caca13… 与 f7e89904…），只做了裁剪。
 * 真实载荷里可空字段是 null，kit 的类型是「可缺省」，这里按 kit 的类型省略字段。
 */

/** 北京时间的某个时刻 → Unix 秒。不经过运行机器的时区，换一台机器跑结果不变。 */
export function beijingSeconds(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  return Date.UTC(year, month - 1, day, hour - 8, minute, second) / 1000
}

/** 2026-12-13 20:37:39（北京时间），主测试场次的第一条事件。 */
export const SAMPLE_TS = beijingSeconds(2026, 12, 13, 20, 37, 39)

const ROOM_ID = 1883358196

export function makeEvent(overrides: Partial<DanmakuMessage> = {}): DanmakuMessage {
  return {
    id: "4dfb4efea31dc3117b8e2a4d0d6b1e911862",
    roomId: ROOM_ID,
    type: "danmaku",
    username: "Nknmn_",
    content: "跑起来",
    timestamp: SAMPLE_TS,
    uid: 379253401,
    guardLevel: 0,
    isAdmin: false,
    dmType: 0,
    sendType: 0,
    userType: 0,
    replyUsername: "",
    medal: { isLight: 0, level: 21, name: "advent" },
    wealthLevel: 3,
    ...overrides,
  }
}

export const smallEmotEvent = makeEvent({
  id: "71600c3926b68f1948618e329e6b1e916440",
  username: "大白胡子摩尔",
  uid: 3493086898423890,
  content: "图四见，没有图四了[赞]",
  wealthLevel: 0,
  emots: {
    "[赞]": {
      count: 1,
      descript: "[赞]",
      emoji: "[赞]",
      url: "http://i0.hdslb.com/bfs/live/2dd666d3651bafe8683acf770b7f4163a5f49809.png",
      width: 20,
      height: 20,
    },
  },
})

export const bigEmotEvent = makeEvent({
  id: "4f914c729f16cee32d0a7299ba6b1e917064",
  username: "艾恩帝卿",
  uid: 14572141,
  content: "抹泪",
  dmType: 1,
  medal: { isLight: 0, level: 23, name: "小碎石" },
  wealthLevel: 14,
  emoticonOptions: {
    url: "http://i0.hdslb.com/bfs/live/52e3fba247046295157d924c271e618200da18c3.png",
    width: 162,
    height: 162,
    emoticonUnique: "room_1883358196_84748",
  },
})

export const entryEvent = makeEvent({
  id: "interact-1883358196-19369597-1797165439",
  type: "entry",
  username: "远处看风景",
  uid: 19369597,
  content: "进入了直播间",
  medal: { isLight: 0, level: 33, name: "蓝停叙" },
  wealthLevel: 0,
})

export const giftEvent = makeEvent({
  id: "a7e4f0a7-d334-47a1-9d06-859eb02459c5",
  type: "gift",
  username: "瑜伽老师曦梦DTfg",
  uid: 3747596965252917,
  content: "投喂了 小花花 ×10",
  giftName: "小花花",
  count: 10,
  price: 100,
  medal: { isLight: 0, level: 12, name: "涅茹兰" },
  wealthLevel: 3,
})

export const guardEvent = makeEvent({
  id: "guard-30655190-119184616-1797085433",
  roomId: 30655190,
  type: "guard",
  username: "-昼_",
  uid: 119184616,
  content: "开通了 舰长 ×1",
  giftName: "舰长",
  count: 1,
  price: 198000,
  duration: 300,
  guardLevel: 3,
  toastAmount: 1,
  toastId: 10003,
  toastName: "舰长",
  toastType: 3,
  medal: undefined,
  wealthLevel: 0,
})

export const superChatEvent = makeEvent({
  id: "20978937",
  type: "superChat",
  username: "与妳的无尽夏",
  uid: 3546915484469693,
  content: "老九今天我生日，能不能祝我生日快乐，早日上魔王S，永远不死！",
  giftName: "醒目留言",
  count: 1,
  price: 50,
  duration: 120,
  deleted: false,
  scAmount: 1,
  scId: 20978937,
  scName: "醒目留言",
  medal: { isLight: 0, level: 12, name: "冰冰月" },
  wealthLevel: 0,
})

export const liveEvent = makeEvent({
  id: "live-1883358196-1797137136",
  type: "live",
  username: "",
  uid: 0,
  content: "开播了",
  timestamp: beijingSeconds(2026, 12, 13, 12, 45, 36),
  medal: undefined,
  wealthLevel: 0,
  replyUsername: undefined,
})

export const preparingEvent = makeEvent({
  ...liveEvent,
  id: "preparing-1883358196-1797165600",
  type: "preparing",
  content: "下播了",
  timestamp: beijingSeconds(2026, 12, 13, 20, 40, 0),
})

export const cutoffEvent = makeEvent({
  ...liveEvent,
  id: "live-cutoff-1883358196-1797165630",
  type: "liveCutoff",
  content: "直播涉及违规内容，已被切断",
  timestamp: beijingSeconds(2026, 12, 13, 20, 40, 30),
})
