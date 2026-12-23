/**
 * 归档接口的响应 schema。所有进入组件的数据都必须先过这里。
 *
 * 事实来源：
 * - 场次、事件分页等信封结构对照 LiveLoom-Web 的 src/query.rs；
 * - 事件载荷对照 DanmakuKit 的 crates/danmaku-kit/src/message.rs，
 *   类型声明沿用 @danmaku-kit/ui 的 DanmakuMessage。
 */
import { EVENT_KINDS, type DanmakuEventCategory } from "@danmaku-kit/ui/events"
import type { BigEmoticonOptions, BmoteEmoticon, DanmakuMessage, InlineEmoticon } from "@danmaku-kit/ui/types"
import { z } from "zod"

const CATEGORIES = ["chat", "gift", "activity"] as const satisfies readonly DanmakuEventCategory[]

/** 事件栏目。与 @danmaku-kit/ui 的分类规则、后端的 category 列三方一致。 */
export type Category = (typeof CATEGORIES)[number]

export const categorySchema = z.enum(CATEGORIES)

/** 场次 ID 是 UUID v5（由主播 UID 与开播时间派生），不是 v4，所以不限版本。 */
export const uuidSchema = z.uuid()

/** 后端把「没有值」的字段输出成显式 null，而共享类型声明的是可选字段；解析时统一成 undefined。 */
function optional<T extends z.ZodType>(schema: T) {
  return schema.nullish().transform((value): z.output<T> | undefined => value ?? undefined)
}

const optionalString = optional(z.string())
const optionalInt = optional(z.int())
const optionalNumber = optional(z.number())
const optionalBoolean = optional(z.boolean())
const optionalIntArray = optional(z.array(z.int()))
const optionalUnknown = optional(z.unknown())

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** B 站原始字段直传时用的是 snake_case，共享类型声明的是 camelCase。 */
const SNAKE_TO_CAMEL = {
  emoticon_unique: "emoticonUnique",
  emoticon_id: "emoticonId",
  is_dynamic: "isDynamic",
  bulge_display: "bulgeDisplay",
  in_player_area: "inPlayerArea",
} as const

/** 两种拼写同时出现时以 camelCase 为准，这样后端哪天改成直出 camelCase 也不用动这里。 */
function restoreCamelKeys(source: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = { ...source }
  for (const [snake, camel] of Object.entries(SNAKE_TO_CAMEL)) {
    if (!(snake in result)) continue
    if (!(camel in result)) result[camel] = result[snake]
    delete result[snake]
  }
  return result
}

const bigEmoticonShape = z.object({
  emoticonUnique: z.string(),
  url: z.string(),
  width: z.number(),
  height: z.number(),
  isDynamic: optionalNumber,
  bulgeDisplay: optionalNumber,
  inPlayerArea: optionalNumber,
})

/**
 * 大表情选项在 Rust 侧是不保证结构的 Value：内容是 B 站原始对象（snake_case），
 * 普通文本弹幕上则是空对象 {}，和共享类型声明的必填结构对不上。
 * 它只是装饰数据——结构对得上就收敛成共享类型，对不上就当作没有大表情
 * （组件会退回文字渲染），绝不让一条大表情让整场弹幕都读不了。
 */
const bigEmoticonSchema = z.unknown().transform((value): BigEmoticonOptions | undefined => {
  if (!isPlainObject(value)) return undefined
  const parsed = bigEmoticonShape.safeParse(restoreCamelKeys(value))
  return parsed.success ? parsed.data : undefined
})

const inlineEmoticonShape = z.object({
  url: z.string(),
  count: optionalInt,
  descript: optionalString,
  emoji: optionalString,
  emoticonId: optionalInt,
  emoticonUnique: optionalString,
  height: optionalNumber,
  width: optionalNumber,
})

/** 行内表情表：逐个条目校验，坏掉的条目丢掉（正文退回原始文字），不牵连其他表情。 */
const emotsSchema = z.unknown().transform((value): Record<string, InlineEmoticon> | undefined => {
  if (!isPlainObject(value)) return undefined
  const result: Record<string, InlineEmoticon> = {}
  for (const [token, raw] of Object.entries(value)) {
    if (!isPlainObject(raw)) continue
    const parsed = inlineEmoticonShape.safeParse(restoreCamelKeys(raw))
    if (parsed.success) result[token] = parsed.data
  }
  return result
})

const medalShape = z.object({
  name: z.string(),
  level: z.int(),
  isLight: z.int(),
})


/**
 * 事件载荷的字段表。
 *
 * 基础字段每条事件都会输出（没有值的是 null）；EventExtra 的平铺字段未使用时整个键不出现，
 * 所以两类都按「可空」处理。顺序与 message.rs 保持一致，方便逐项对照。
 *
 * satisfies 保证共享类型里声明的每个字段都在表里：库升级新增字段而这里没跟上时，
 * 会报编译错误，而不是默默把新字段丢掉。
 */
const eventShape = {
  // ---- DanmakuEvent 基础字段 ----
  id: z.string(),
  roomId: z.int(),
  type: z.enum(EVENT_KINDS),
  username: z.string(),
  content: z.string(),
  contentTrans: optionalString,
  timestamp: z.int(),
  avatar: optionalString,
  medal: optional(medalShape),
  wealthLevel: optionalInt,
  uid: z.int(),
  color: z.int(),
  guardLevel: z.int(),
  isAdmin: z.boolean(),
  dmType: z.int(),
  price: optionalInt,
  giftName: optionalString,
  count: optionalInt,
  backgroundColor: optionalString,
  backgroundBottomColor: optionalString,
  backgroundPriceColor: optionalString,
  messageFontColor: optionalString,
  backgroundImage: optionalString,
  emots: emotsSchema,
  emoticonOptions: bigEmoticonSchema,
  replyUid: optionalInt,
  replyUsername: optionalString,
  contributionRank: optionalInt,
  bubbleColor: optionalString,

  // ---- 弹幕补充 ----
  idStr: optionalString,
  sign: optionalString,
  sendType: optionalInt,
  userType: optionalInt,
  userLvl: optionalInt,
  guardLeader: optionalBoolean,
  isMirror: optionalBoolean,
  nameColor: optionalString,
  // 大表情包：键是表情 token，值是图片地址与尺寸。缺地址的条目丢掉，不让一条坏数据整场失败。
  bmotes: optional(
    z.record(z.string(), z.unknown()).transform((value): Record<string, BmoteEmoticon> | undefined => {
      const result: Record<string, BmoteEmoticon> = {}
      for (const [token, raw] of Object.entries(value)) {
        if (!isPlainObject(raw) || typeof raw.url !== "string") continue
        result[token] = {
          url: raw.url,
          width: typeof raw.width === "number" ? raw.width : null,
          height: typeof raw.height === "number" ? raw.height : null,
        }
      }
      return Object.keys(result).length > 0 ? result : undefined
    }),
  ),

  // ---- 礼物 / 大航海 / 醒目留言 ----
  coinType: optionalString,
  giftAction: optionalString,
  giftIcon: optionalString,
  giftRemain: optionalInt,
  bizSource: optionalString,
  receiver: optionalUnknown,
  blindGift: optionalUnknown,
  duration: optionalInt,
  toastType: optionalInt,
  toastAmount: optionalInt,
  toastAmountUnit: optionalString,
  toastName: optionalString,
  toastTotalCount: optionalInt,
  toastId: optionalInt,
  effectId: optionalInt,
  deleted: optionalBoolean,
  scId: optionalInt,
  scName: optionalString,
  scAmount: optionalInt,
  scIds: optionalIntArray,
  rate: optionalInt,
  token: optionalString,
  transMark: optionalInt,
  isAudited: optionalInt,
  avatarFrame: optionalString,

  // ---- 进场互动 / 特效 ----
  action: optionalInt,
  actionText: optionalString,
  relation: optionalUnknown,
  textColor: optionalString,
  background: optionalString,
  backgroundAnimated: optionalString,
  business: optionalInt,
  showAvatar: optionalInt,
  showWealthMedal: optionalBoolean,

  // ---- 撤回 ----
  recallType: optionalInt,
  targetId: optionalString,

  // ---- 房间状态 ----
  fans: optionalInt,
  fansclub: optionalInt,
  area: optionalString,
  parentArea: optionalString,
  areaId: optionalInt,
  parentAreaId: optionalInt,
  watched: optionalInt,
  online: optionalInt,
  likes: optionalInt,

  // ---- 静默 / 禁言 ----
  muteBy: optionalString,
  muteLevel: optionalInt,
  muteLength: optionalInt,
  operator: optionalInt,
  blockExpired: optionalInt,
  validPeriod: optionalString,

  // ---- 房管 ----
  mod: optionalInt,
  mods: optionalIntArray,

  // ---- 通知与特效弹幕 ----
  messageRaw: optionalUnknown,
  terminals: optionalIntArray,

  // ---- 天选抽奖 ----
  messageToJoin: optionalString,
  requirement: optionalString,
  rewardName: optionalString,
  rewardNum: optionalInt,
  rewardImage: optionalString,
  giftCount: optionalInt,
  giftId: optionalInt,
  giftPrice: optionalInt,

  // ---- 红包 ----
  priceNormalized: optionalNumber,
  priceForUsers: optionalNumber,
  priceForStreamer: optionalNumber,
  icon: optionalString,
  list: optionalUnknown,
  rewards: optionalUnknown,
  mvpAmount: optionalInt,
  mvpIcon: optionalString,

  // ---- 开播 ----
  initial: optionalBoolean,
  specialTypes: optionalUnknown,

  // ---- 在线榜 ----
  rankType: optionalString,
} satisfies Record<keyof DanmakuMessage, z.ZodType>

/**
 * 事件载荷。输出类型直接标注成共享的 DanmakuMessage：某个字段的校验结果一旦和库的声明对不上，
 * 这里就会报编译错误。
 */
export const danmakuMessageSchema: z.ZodType<DanmakuMessage> = z.object(eventShape)

/** GET /api/v1/sessions 里的单场摘要。字段名保持后端的 snake_case。 */
export const sessionSummarySchema = z.object({
  session_id: uuidSchema,
  streamer_uid: z.string(),
  room_id: z.string(),
  streamer_name: z.string(),
  title: z.string(),
  live_start_ms: z.int(),
  /** 最晚一条事件时间 +1ms，表示「录到这里」，不是下播时间。 */
  observed_until_ms: z.int(),
  ended: z.boolean(),
  live_end_ms: z.nullable(z.int()),
  end_source: z.nullable(z.string()),
  watched: z.nullable(z.int()),
  likes: z.nullable(z.int()),
  /** 开播时的直播间封面（B 站 `user_cover`）。老数据没有封面时为 null。 */
  cover_url: z.nullable(z.string()),
  event_count: z.int(),
})

export type SessionSummary = z.output<typeof sessionSummarySchema>

export const sessionListResponseSchema = z.object({
  sessions: z.array(sessionSummarySchema),
  /** 符合筛选条件的总场次数，不受 limit / offset 影响。 */
  total: z.int(),
})

/** GET /api/v1/streamers/{uid} 的累计数字。 */
export const streamerProfileSchema = z.object({
  streamer_uid: z.string(),
  streamer_name: z.string(),
  room_id: z.string(),
  title: z.string(),
  session_count: z.int(),
  event_count: z.int(),
  watched: z.int(),
  likes: z.int(),
  first_live_start_ms: z.int(),
  last_live_start_ms: z.int(),
  live: z.boolean(),
  org: z.nullable(z.string()),
  division: z.nullable(z.string()),
  avatar_url: z.nullable(z.string()),
})

export type StreamerProfile = z.output<typeof streamerProfileSchema>

/** 点阵里的一天：只有真的直播过的日子才会出现。 */
export const streamerDaySchema = z.object({
  /** 北京时间日期 YYYY-MM-DD。 */
  day: z.string(),
  sessions: z.int(),
  events: z.int(),
  watched: z.int(),
})

export type StreamerDay = z.output<typeof streamerDaySchema>

export const streamerProfileResponseSchema = z.object({
  streamer: streamerProfileSchema,
  days: z.int(),
  start_day: z.string(),
  end_day: z.string(),
  activity: z.array(streamerDaySchema),
})

export type StreamerProfileResponse = z.output<typeof streamerProfileResponseSchema>

export const eventCountsSchema = z.object({
  chat: z.int(),
  gift: z.int(),
  activity: z.int(),
})

/** GET /api/v1/sessions/{id}：摘要字段打平，外加各栏目事件数。 */
export const sessionDetailSchema = sessionSummarySchema.extend({
  event_counts: eventCountsSchema,
  heat: z.array(z.object({
    category: categorySchema,
    first_ms: z.int(),
    count: z.int(),
    chats: z.int().optional(),
    entries: z.int().optional(),
    likes: z.int().optional(),
    spend_milli_yuan: z.int().optional(),
  })).optional(),
  subtitle_batches: z.int().optional(),
  analysis_reports: z.int().optional(),
  recognition_version: z.int().optional(),
  songs: z.array(z.object({
    title_guess: z.string().nullish(),
    performance_type: z.string().optional(),
    source_count: z.int().optional(),
    start_ms: z.int(),
    end_ms: z.int(),
    singing_ms: z.int(),
    needs_review: z.boolean(),
  })).optional(),
})

export type SessionDetail = z.output<typeof sessionDetailSchema>

/** GET /api/v1/sessions/{id}/events 的一页。truncated 只反映「总数是否超过 2000」，和分页无关，不进入数据层。 */
export const eventPageSchema = z.object({
  events: z.array(danmakuMessageSchema),
  previous: z.string().nullish(),
  /** 下一页游标 `<event_ts_ms>:<message_id>`；null 表示到底。 */
  next: z.nullable(z.string()),
  /** 当前栏目的事件总数，不受分页影响。 */
  total: z.int(),
})

export type EventPage = z.output<typeof eventPageSchema>

export const onlineSampleSchema = z.object({
  at_ms: z.int(),
  online: z.int(),
  high_energy: z.int(),
})

export type OnlineSample = z.output<typeof onlineSampleSchema>

export const onlineSamplesResponseSchema = z.object({
  session_id: uuidSchema,
  samples: z.array(onlineSampleSchema),
})

export const sourcesSchema = z.object({
  can_choose: z.boolean(),
  viewer: uuidSchema.optional(),
  moderator: z.boolean().optional(),
  recommended: uuidSchema.nullish(),
  ratings: z.array(z.object({
    run_id: uuidSchema, windows: z.int(), reviewers: z.int(), preferences: z.int(), decisive: z.int(),
  })).optional(),
  runs: z.array(z.object({
    run_id: uuidSchema, contributor_id: uuidSchema, kind: z.enum(["subtitle", "analysis", "song"]),
    model: z.string(), model_version: z.string().nullish(), recorder_version: z.string().nullish(),
    revision: z.int(), start_ms: z.int(), end_ms: z.int(), count: z.int(),
    input_run_id: uuidSchema.nullish(), pinned: z.boolean(), own: z.boolean(),
    intervals: sessionDetailSchema.shape.songs.nullish(),
    coverage_ms: z.int().nullish(), gaps: z.int().nullish(),
  })),
})
export type Sources = z.output<typeof sourcesSchema>
export type Source = Sources["runs"][number]

export const subtitlesSchema = z.object({
  run_id: uuidSchema.nullish(),
  session_id: uuidSchema,
  batch_count: z.int(),
  segments: z.array(z.object({
    segment_id: z.string().optional(),
    start_ms: z.int(),
    end_ms: z.int(),
    text: z.string(),
    language: z.string().nullish(),
    speaker: z.string().nullish(),
    confidence: z.number().nullish(),
    source: z.string(),
  })),
})

export const analysesSchema = z.object({
  session_id: uuidSchema,
  reports: z.array(z.object({
    report_id: uuidSchema.optional(),
    window_start_ms: z.int(),
    window_end_ms: z.int(),
    generated_at_ms: z.int(),
    provider: z.string(),
    model: z.string(),
    summary: z.string(),
    highlights: z.array(z.object({ at_ms: z.int(), title: z.string(), detail: z.string() })),
    topics: z.array(z.string()),
    keywords: z.array(z.string()),
    danmaku_context_included: z.boolean(),
    chat_tokens_used: z.int(),
  })),
})

export type Subtitles = z.output<typeof subtitlesSchema>
export type Analyses = z.output<typeof analysesSchema>

export const roomChangeSchema = z.object({
  seq: z.int(),
  title: z.string(),
  area: z.nullable(z.string()),
  parent_area: z.nullable(z.string()),
  area_id: z.nullable(z.int()),
  parent_area_id: z.nullable(z.int()),
})

export type RoomChange = z.output<typeof roomChangeSchema>

export const roomChangesResponseSchema = z.object({
  session_id: uuidSchema,
  changes: z.array(roomChangeSchema),
})

/** GET /api/v1/overview 的累计数字。缺失的汇总不当作 0，由字段本身区分。 */
export const overviewTotalsSchema = z.object({
  sessions: z.int(),
  streamers: z.int(),
  events: z.int(),
  /** 全部弹幕条数（只数 danmaku）。 */
  chats: z.int(),
  watched: z.int(),
  likes: z.int(),
  live_sessions: z.int(),
  live_streamers: z.int(),
  watched_sessions: z.int(),
  first_live_start_ms: z.nullable(z.int()),
})

export type OverviewTotals = z.output<typeof overviewTotalsSchema>

export const overviewBucketSchema = z.object({
  at_ms: z.int(),
  events: z.int(),
  /** 进场事件数。 */
  entries: z.int(),
  /** 弹幕数。 */
  chats: z.int(),
  /** 礼物相关事件数（gift / superChat / guard）。 */
  gifts: z.int(),
  /** 这一小时的平均在线人数；没有采样时为 null。 */
  online_avg: z.nullable(z.int()),
  active_sessions: z.int(),
})

export type OverviewBucket = z.output<typeof overviewBucketSchema>

export const overviewWindowSchema = z.object({
  /** 当前跨度：24h / 7d / 30d。 */
  range: z.string(),
  /** 每桶宽度（毫秒）。 */
  bucket_ms: z.int(),
  /** 跨度换算成小时，给「最近 N 小时」这类文案用。 */
  hours: z.int(),
  start_ms: z.int(),
  end_ms: z.int(),
  events: z.int(),
  previous_events: z.int(),
  peak: z.nullable(overviewBucketSchema),
  buckets: z.array(overviewBucketSchema),
})

export type OverviewWindow = z.output<typeof overviewWindowSchema>

export const overviewSchema = z.object({
  totals: overviewTotalsSchema,
  window: overviewWindowSchema,
})

export type Overview = z.output<typeof overviewSchema>

/** 兼容 /status 的数据库状态与统计数据。 */
export const statusSchema = z.object({
  online: z.boolean(),
  /** 查询数据库的往返耗时（毫秒）。 */
  latency_ms: z.int(),
  live_sessions: z.int(),
  streamers: z.int(),
})

export type SiteStatus = z.output<typeof statusSchema>

/** 首页曲线的时间跨度。 */
export const OVERVIEW_RANGES = ["24h", "7d", "30d"] as const

export type OverviewRange = (typeof OVERVIEW_RANGES)[number]

export const overviewRangeSchema = z.enum(OVERVIEW_RANGES).catch("24h")

/** GET /api/v1/streamers 的一位主播。会话数、事件数是累计值，其余取自最近一场。 */
export const streamerSummarySchema = z.object({
  streamer_uid: z.string(),
  streamer_name: z.string(),
  room_id: z.string(),
  title: z.string(),
  session_count: z.int(),
  event_count: z.int(),
  first_live_start_ms: z.int(),
  last_live_start_ms: z.int(),
  live: z.boolean(),
  /** 所属社团。null 表示「个人势/其他社团」。 */
  org: z.nullable(z.string()),
  /** 所属分区。个人势/其他社团的主播也可以有。 */
  division: z.nullable(z.string()),
  /** 主播头像。没有时为 null，界面用名字首字兜底。 */
  avatar_url: z.nullable(z.string()),
  /** 最近一场的开播时间（毫秒）。 */
  latest_live_start_ms: z.int(),
  /** 在播时已播时长（毫秒）；不在播为 null。 */
  live_elapsed_ms: z.nullable(z.int()),
  /** 最近一场的在线人数峰值。 */
  online_peak: z.nullable(z.int()),
  /** 累计观看人数（最近一场）。 */
  watched: z.nullable(z.int()),
})

export type StreamerSummary = z.output<typeof streamerSummarySchema>

export const streamerListResponseSchema = z.object({
  streamers: z.array(streamerSummarySchema),
})

/** 名录里出现过的社团与它下面的分区。 */
export const orgEntrySchema = z.object({
  name: z.string(),
  divisions: z.array(z.string()),
  streamers: z.int(),
})

export type OrgEntry = z.output<typeof orgEntrySchema>

export const streamerTaxonomySchema = z.object({
  orgs: z.array(orgEntrySchema),
  /** 没有社团的主播数，对应界面上的「个人势/其他社团」。 */
  unclassified: z.int(),
})

export type StreamerTaxonomy = z.output<typeof streamerTaxonomySchema>

export const roleSchema = z.enum(["contributor", "admin", "super_admin"])
export const accountSchema = z.object({ id: z.uuid(), username: z.string(), role: roleSchema })
export type Account = z.output<typeof accountSchema>
export const adminSessionSchema = z.discriminatedUnion("authenticated", [
  z.object({ authenticated: z.literal(true), account: accountSchema }),
  z.object({ authenticated: z.literal(false), setup_required: z.boolean().optional() }),
])

export const accountListSchema = z.object({ accounts: z.array(accountSchema) })
export const deviceCredentialSchema = z.object({ id: z.uuid(), name: z.string(), token: z.string() })
export const invitationSchema = z.object({ code: z.string() })
export const announcementListSchema = z.array(z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  published_at_ms: z.int(),
  revision: z.int().positive(),
}))
export type Announcement = z.output<typeof announcementListSchema>[number]
export type AnnouncementContent = Pick<Announcement, "title" | "body">

export const defaultRoomsSchema = z.object({
  rooms: z.array(z.object({
    room_id: z.string(),
    remark: z.string().nullable(),
    enabled: z.boolean(),
  })),
})
export type DefaultRoom = z.output<typeof defaultRoomsSchema>["rooms"][number]

export const deviceListSchema = z.object({
  devices: z.array(z.object({
    id: z.uuid(), name: z.string(), username: z.string().nullable(),
    created_at_ms: z.int(), revoked_at_ms: z.int().nullable(), batches: z.int(),
    subtitle_batches: z.int().optional(), analysis_reports: z.int().optional(),
  })),
})
export const auditSchema = z.object({
  items: z.array(z.object({
    username: z.string(), action: z.string(), target: z.string(), at_ms: z.int(),
  })),
})
export const submissionsSchema = z.object({
  has_more: z.boolean(),
  items: z.array(z.object({
    id: z.uuid(), session_id: z.uuid(), title: z.string(), streamer: z.string(),
    username: z.string().nullable(), device: z.string().nullable(), device_id: z.uuid().nullable(),
    received_at_ms: z.int().nullable(), included: z.boolean().nullable(),
    event_count: z.int().nullable(), sample: z.string().nullable(), event_type: z.string().nullable(),
  })),
})
export const submissionDetailSchema = z.object({
  events: z.array(z.object({
    id: z.string(), type: z.string(), username: z.string(), content: z.string(), timestamp: z.number(),
  })),
  summary: z.unknown().optional(),
})

export type AdminSession = z.output<typeof adminSessionSchema>

/** 管理端场次：公开摘要 + 撤回时间。 */
export const adminSessionSummarySchema = sessionSummarySchema.extend({
  withdrawn_at_ms: z.nullable(z.int()),
  merge_empty: z.boolean().default(false),
})

export type AdminSessionSummary = z.output<typeof adminSessionSummarySchema>

export const adminSessionListResponseSchema = z.object({
  sessions: z.array(adminSessionSummarySchema),
  total: z.int(),
  /** 其中已撤回的场次数。 */
  withdrawn: z.int(),
})

export type AdminSessionListResponse = z.output<typeof adminSessionListResponseSchema>
