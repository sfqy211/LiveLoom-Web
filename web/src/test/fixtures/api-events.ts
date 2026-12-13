/**
 * 事件载荷的线上原始形态（还没经过数据层归一化）：显式 null、snake_case 的嵌套键、
 * 不在共享类型里的 bmotes 都原样保留，和 curl 看到的一致。
 * 结构照着真实接口的样本抄写，用户、房间、链接全部换成编造的值。
 */

/** 文本类事件共有的「空值」：后端没有值的字段一律显式输出 null。 */
const EMPTY = {
  avatar: null,
  backgroundBottomColor: null,
  backgroundColor: null,
  backgroundImage: null,
  backgroundPriceColor: null,
  count: null,
  emoticonOptions: null,
  emots: null,
  giftName: null,
  messageFontColor: null,
  price: null,
  replyUid: null,
  replyUsername: null,
  wealthLevel: null,
} as const

/**
 * JSON 序列化会丢掉值为 undefined 的键。夹具可能不经 MSW 直接喂给 schema，
 * 所以在这里先做同样的清理，保证「线上没有的键」在夹具里也真的不存在。
 */
function wire<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T
}

export const EVENT_ROOM_ID = 1000
/** 北京时间 2026-12-13 18:50:07，落在第一场夹具的直播时段里。 */
export const FIRST_EVENT_TIMESTAMP = 1_797_159_007

export const wireDanmaku = {
  ...EMPTY,
  avatar: "https://i0.hdslb.com/bfs/face/0001.jpg",
  color: 14893055,
  content: "前排",
  dmType: 0,
  // 普通文本弹幕上这里是空对象，不是 null
  emoticonOptions: {},
  guardLevel: 1,
  id: "0fbfd9808c9313f7413855649c6b1d581931",
  idStr: "0fbfd9808c9313f7413855649c6b1d581931",
  isAdmin: false,
  medal: { isLight: 1, level: 48, name: "小灯笼" },
  nameColor: "#FF7C28",
  roomId: EVENT_ROOM_ID,
  sendType: 0,
  timestamp: FIRST_EVENT_TIMESTAMP,
  type: "danmaku",
  uid: 10001,
  userLvl: 29,
  userType: 0,
  username: "观众甲",
  wealthLevel: 42,
  // 没有回复对象时是空串而不是 null
  replyUsername: "",
}

/** 带大表情的弹幕：emoticonOptions 是 B 站原始对象直传，键名是 snake_case。 */
export const wireBigEmoticonDanmaku = {
  ...wireDanmaku,
  bubbleColor: "#1453BAFF,#3353BAFF,#3353BAFF",
  content: "啥意思",
  dmType: 1,
  emoticonOptions: {
    bulge_display: 1,
    emoticon_unique: "official_1",
    height: 162,
    in_player_area: 1,
    is_dynamic: 1,
    url: "https://i0.hdslb.com/bfs/garb/0001.png",
    width: 162,
  },
  guardLevel: 3,
  id: "1473fcbce69481fd42e00120556b1d581925",
  idStr: "1473fcbce69481fd42e00120556b1d581925",
  nameColor: "#00D1F1",
  timestamp: FIRST_EVENT_TIMESTAMP,
  uid: 10002,
  userLvl: 20,
  username: "观众乙",
  wealthLevel: 31,
}

/** 带行内表情的弹幕：emots 与 bmotes 同时出现，前者的键也是 snake_case。 */
export const wireInlineEmoticonDanmaku = {
  ...wireDanmaku,
  bmotes: {
    "[大哭]": {
      height: 20,
      url: "https://i0.hdslb.com/bfs/live/0001.png",
      width: 20,
    },
  },
  content: "到底是谁在中奖[大哭][大哭]",
  emots: {
    "[大哭]": {
      count: 5,
      descript: "[大哭]",
      emoji: "[大哭]",
      emoticon_id: 263,
      emoticon_unique: "emoji_263",
      height: 20,
      url: "https://i0.hdslb.com/bfs/live/0001.png",
      width: 20,
    },
  },
  guardLevel: 0,
  id: "190a7180cc198be2045f8129a76b1d637145",
  idStr: "190a7180cc198be2045f8129a76b1d637145",
  medal: { isLight: 1, level: 4, name: "宵嘻乐" },
  timestamp: FIRST_EVENT_TIMESTAMP + 1,
  uid: 10003,
  userLvl: 0,
  username: "观众丙",
  wealthLevel: 8,
}

export const wireEntry = wire({
  ...wireDanmaku,
  avatar: null,
  color: 16777215,
  content: "进入了直播间",
  guardLevel: 0,
  id: `interact-${EVENT_ROOM_ID}-20001-${FIRST_EVENT_TIMESTAMP}`,
  idStr: undefined,
  medal: { isLight: 1, level: 14, name: "绿冻" },
  nameColor: undefined,
  replyUsername: null,
  sendType: undefined,
  timestamp: FIRST_EVENT_TIMESTAMP,
  type: "entry",
  uid: 20001,
  userLvl: undefined,
  userType: undefined,
  username: "观众丁",
  wealthLevel: null,
})

export const wireGift = wire({
  ...wireDanmaku,
  avatar: "https://i0.hdslb.com/bfs/face/0002.jpg",
  color: 16777215,
  content: "投喂了 粉丝团灯牌 ×1",
  count: 1,
  giftName: "粉丝团灯牌",
  guardLevel: 0,
  id: "71ece80d-8fc0-4c06-acf5-bc6fc7d4b98d",
  idStr: undefined,
  medal: { isLight: 1, level: 22, name: "知噜意" },
  nameColor: undefined,
  price: 100,
  replyUsername: null,
  sendType: undefined,
  timestamp: FIRST_EVENT_TIMESTAMP + 2,
  type: "gift",
  uid: 20002,
  userLvl: undefined,
  userType: undefined,
  username: "观众戊",
  wealthLevel: null,
})

export const wireGuard = wire({
  ...wireDanmaku,
  avatar: null,
  color: 16777215,
  content: "开通了 舰长 ×1",
  count: 1,
  duration: 300,
  giftName: "舰长",
  guardLevel: 3,
  id: `guard-${EVENT_ROOM_ID}-20003-${FIRST_EVENT_TIMESTAMP + 3}`,
  idStr: undefined,
  medal: null,
  nameColor: undefined,
  price: 198000,
  priceNormalized: 198,
  replyUsername: null,
  sendType: undefined,
  timestamp: FIRST_EVENT_TIMESTAMP + 3,
  toastAmount: 1,
  toastId: 10003,
  toastName: "舰长",
  toastType: 3,
  type: "guard",
  uid: 20003,
  userLvl: undefined,
  userType: undefined,
  username: "观众己",
  wealthLevel: null,
})

export const wireSuperChat = wire({
  ...wireDanmaku,
  avatar: "https://i0.hdslb.com/bfs/face/0003.jpg",
  backgroundBottomColor: "#2A60B2",
  backgroundColor: "#EDF5FF",
  // 空串也是合法值，不能当成 null 处理
  backgroundImage: "",
  backgroundPriceColor: "#7497CD",
  color: 16777215,
  content: "主播加油",
  count: 1,
  deleted: false,
  duration: 5,
  giftName: "醒目留言",
  guardLevel: 0,
  id: "20964939",
  idStr: undefined,
  isAudited: 0,
  medal: { isLight: 1, level: 16, name: "小灯笼" },
  messageFontColor: "#A3F6FF",
  nameColor: undefined,
  price: 2,
  priceNormalized: 2,
  rate: 1000,
  replyUsername: null,
  scAmount: 1,
  scId: 20964939,
  scName: "醒目留言",
  sendType: undefined,
  timestamp: FIRST_EVENT_TIMESTAMP + 4,
  token: "5003E3C2",
  transMark: 0,
  type: "superChat",
  uid: 20004,
  userLvl: undefined,
  userType: undefined,
  username: "观众庚",
  wealthLevel: null,
})

/** 开播、下播、切断这类房间状态行：没有用户，username 是空串、uid 是 0。 */
function wireLiveStatus(type: "live" | "preparing" | "liveCutoff", timestamp: number, content: string) {
  return wire({
    ...wireDanmaku,
    avatar: null,
    color: 16777215,
    content,
    guardLevel: 0,
    id: `${type}-${EVENT_ROOM_ID}-${timestamp}`,
    idStr: undefined,
    isAdmin: false,
    medal: null,
    nameColor: undefined,
    replyUsername: null,
    sendType: undefined,
    timestamp,
    type,
    uid: 0,
    userLvl: undefined,
    userType: undefined,
    username: "",
    wealthLevel: null,
  })
}

export const wireLive = wireLiveStatus("live", FIRST_EVENT_TIMESTAMP - 60, "开播了")
export const wirePreparing = wireLiveStatus("preparing", FIRST_EVENT_TIMESTAMP + 3000, "下播了")
export const wireLiveCutoff = wireLiveStatus("liveCutoff", FIRST_EVENT_TIMESTAMP + 4000, "直播被切断")

/** 归档里会出现的事件类型各一条，时间升序。 */
export const wireEventsOfEveryType = [
  wireLive,
  wireEntry,
  wireDanmaku,
  wireBigEmoticonDanmaku,
  wireInlineEmoticonDanmaku,
  wireGift,
  wireGuard,
  wireSuperChat,
  wirePreparing,
  wireLiveCutoff,
].sort((a, b) => a.timestamp - b.timestamp || (a.id < b.id ? -1 : 1))

/** 游标：<event_ts_ms>:<message_id>。message_id 就是载荷的 id，里面可能带冒号。 */
export function cursorOf(event: { id: string; timestamp: number }): string {
  return `${event.timestamp * 1000}:${event.id}`
}

/** 生成一串时间升序、id 各不相同的弹幕，用于分页测试。 */
export function wireDanmakuSeries(count: number, firstTimestamp = FIRST_EVENT_TIMESTAMP) {
  return Array.from({ length: count }, (_, index) => ({
    ...wireDanmaku,
    content: `第 ${index + 1} 条`,
    id: `dm-${String(index).padStart(4, "0")}`,
    timestamp: firstTimestamp + index,
    uid: 30000 + index,
    username: `观众${index}`,
  }))
}

/** 按 limit 把事件切成页，返回每页的响应体（与后端的切页规则一致：取满才给 next）。 */
export function paginate(events: object[], limit: number, total = events.length) {
  const pages: Array<{ events: object[]; next: string | null; total: number; truncated: boolean }> = []
  for (let offset = 0; offset < events.length; offset += limit) {
    const slice = events.slice(offset, offset + limit)
    const last = slice[slice.length - 1] as { id: string; timestamp: number }
    pages.push({
      events: slice,
      // 只有本页取满才可能有下一页
      next: slice.length === limit ? cursorOf(last) : null,
      total,
      truncated: total > 2000,
    })
  }
  return pages
}

/** 事件分页响应体。 */
export function eventPageResponse(events: object[], next: string | null, total: number, truncated = false) {
  return { events, next, total, truncated }
}
