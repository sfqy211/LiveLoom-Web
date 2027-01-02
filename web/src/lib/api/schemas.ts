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

/** 演唱识别的可信状态。 */
export const IDENTIFICATION_STATUSES = ["pending", "auto", "confirmed", "review", "none", "rejected"] as const

export type IdentificationStatus = (typeof IDENTIFICATION_STATUSES)[number]

export const identificationStatusSchema = z.enum(IDENTIFICATION_STATUSES)

/**
 * 一段演唱的识别结果（「定歌名」）。
 *
 * - `pending`：尚未处理，没有歌名；
 * - `auto`：自动识别且可信；
 * - `confirmed`：人工确认或纠正；
 * - `review`：有候选但不够可信，title / artist / library_song_id 是得分最高的那个候选（可能全为 null）；
 * - `none`：没有达到下限的候选；`rejected`：人工判定「都不是」。后两种没有歌名。
 */
export const identificationSchema = z.object({
  status: identificationStatusSchema,
  library_song_id: uuidSchema.nullable(),
  title: z.string().nullable(),
  artist: z.string().nullable(),
  score: z.number(),
})

export type Identification = z.output<typeof identificationSchema>

/**
 * 既有场次接口里的 `identification` 是后加的可选字段：结构对不上就当作没有
 * （界面退回 title_guess 的显示），绝不让一段演唱的识别结果让整场弹幕都读不了。
 */
const optionalIdentification = z
  .unknown()
  .transform((value): Identification | undefined => {
    const parsed = identificationSchema.safeParse(value)
    return parsed.success ? parsed.data : undefined
  })
  .optional()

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
    /** 「定歌名」的结果。老数据没有这个字段。 */
    identification: optionalIdentification,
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

/* ==========================================================================
 * 歌单 / 日程（「定歌名」的公开读接口，/api/v1/songbook/…）
 * 时间戳一律 Unix 毫秒，日期一律北京时间；场次与歌曲的 ID 都是 UUID。
 * ========================================================================== */

export const SONG_SORTS = ["count", "recent", "title"] as const

export type SongSort = (typeof SONG_SORTS)[number]

export const songSortSchema = z.enum(SONG_SORTS)

/** GET /songbook/songs 里的一首歌：曲库条目加上「谁唱过、唱了几次」。 */
export const songbookSongSummarySchema = z.object({
  library_song_id: uuidSchema,
  title: z.string(),
  artist: z.string(),
  /** 语种标签，例如 "zh"。没有归类时为 null。 */
  language: z.string().nullable(),
  sing_count: z.int(),
  session_count: z.int(),
  first_sung_at_ms: z.int(),
  last_sung_at_ms: z.int(),
  streamers: z.array(z.object({
    streamer_uid: z.string(),
    streamer_name: z.string(),
    sing_count: z.int(),
  })),
})

export type SongbookSongSummary = z.output<typeof songbookSongSummarySchema>

/** 按游标分页的列表信封。`next_cursor` 为 null 表示到底，不能再请求。 */
export const songbookListResponseSchema = z.object({
  items: z.array(songbookSongSummarySchema),
  next_cursor: z.nullable(z.string()),
  total: z.int(),
})

export type SongbookListResponse = z.output<typeof songbookListResponseSchema>

/** GET /songbook/songs/{id}：单曲摘要，不带主播列表。没有演唱记录时首/末时间为 null。 */
export const songbookSongDetailSchema = songbookSongSummarySchema
  .omit({ streamers: true })
  .extend({
    first_sung_at_ms: z.nullable(z.int()),
    last_sung_at_ms: z.nullable(z.int()),
  })

export type SongbookSongDetail = z.output<typeof songbookSongDetailSchema>

/** 一段演唱：这首歌在某一场的哪一个时刻唱的。 */
export const songbookOccurrenceSchema = z.object({
  session_id: uuidSchema,
  streamer_uid: z.string(),
  streamer_name: z.string(),
  session_title: z.string(),
  live_start_ms: z.int(),
  start_ms: z.int(),
  end_ms: z.int(),
  status: identificationStatusSchema,
  score: z.number(),
})

export type SongbookOccurrence = z.output<typeof songbookOccurrenceSchema>

export const songbookOccurrencesResponseSchema = z.object({
  items: z.array(songbookOccurrenceSchema),
  next_cursor: z.nullable(z.string()),
})

export type SongbookOccurrencesResponse = z.output<typeof songbookOccurrencesResponseSchema>

/** 日历里的一场：场次摘要加演唱计数。 */
export const songbookCalendarSessionSchema = z.object({
  session_id: uuidSchema,
  streamer_uid: z.string(),
  streamer_name: z.string(),
  room_id: z.string(),
  title: z.string(),
  live_start_ms: z.int(),
  live_end_ms: z.nullable(z.int()),
  cover_url: z.nullable(z.string()),
  song_count: z.int(),
  identified_count: z.int(),
})

export type SongbookCalendarSession = z.output<typeof songbookCalendarSessionSchema>

export const songbookDaySchema = z.object({
  /** 北京时间日期 YYYY-MM-DD。 */
  date: z.string(),
  sessions: z.array(songbookCalendarSessionSchema),
})

export type SongbookDay = z.output<typeof songbookDaySchema>

/** GET /songbook/calendar?month=YYYY-MM。`days` 只含有场次的日期；`truncated` 表示没有列全。 */
export const songbookCalendarResponseSchema = z.object({
  month: z.string(),
  days: z.array(songbookDaySchema),
  truncated: z.boolean(),
})

export type SongbookCalendarResponse = z.output<typeof songbookCalendarResponseSchema>

export const songbookSessionSchema = songbookCalendarSessionSchema.omit({
  song_count: true,
  identified_count: true,
})

export type SongbookSession = z.output<typeof songbookSessionSchema>

/** GET /songbook/sessions/{id}/songs 里的一首歌：一段演唱加识别结果。 */
export const songbookSessionSongSchema = z.object({
  start_ms: z.int(),
  end_ms: z.int(),
  singing_ms: z.int(),
  performance_type: z.string(),
  needs_review: z.boolean(),
  /** 主播报幕时说的歌名；没有报幕为 null。 */
  announced_title: z.nullable(z.string()),
  source_count: z.int(),
  identification: identificationSchema,
})

export type SongbookSessionSong = z.output<typeof songbookSessionSongSchema>

export const songbookSessionSongsResponseSchema = z.object({
  session: songbookSessionSchema,
  songs: z.array(songbookSessionSongSchema),
})

export type SongbookSessionSongsResponse = z.output<typeof songbookSessionSongsResponseSchema>

/* ==========================================================================
 * 曲库与演唱识别（管理接口，/api/v1/admin/songbook/…）
 * ========================================================================== */

export const songbookStatsSchema = z.object({
  library_count: z.int(),
  disabled_count: z.int(),
  pending_count: z.int(),
  auto_count: z.int(),
  confirmed_count: z.int(),
  review_count: z.int(),
  none_count: z.int(),
  rejected_count: z.int(),
  /** 曲库的修订号：每次改动加一，识别 worker 据此决定要不要重扫。 */
  library_revision: z.int(),
  worker_enabled: z.boolean(),
})

export type SongbookStats = z.output<typeof songbookStatsSchema>

/** 曲库条目的来源：手工录入，或从在线歌词源（LRCLIB / QQ 音乐）抓取。 */
export const LIBRARY_SOURCES = ["manual", "lrclib", "qq"] as const

export type LibrarySource = (typeof LIBRARY_SOURCES)[number]

export const librarySourceSchema = z.enum(LIBRARY_SOURCES)

export const librarySongAdminSchema = z.object({
  library_song_id: uuidSchema,
  title: z.string(),
  artist: z.string(),
  aliases: z.array(z.string()),
  language: z.nullable(z.string()),
  lyrics: z.string(),
  lyrics_preview: z.string(),
  source: librarySourceSchema,
  /** 在来源歌词源里的键；手工录入为 null。 */
  source_key: z.nullable(z.string()),
  disabled: z.boolean(),
  match_counts: z.object({
    auto: z.int(),
    confirmed: z.int(),
    review: z.int(),
    total: z.int(),
  }),
  created_at_ms: z.int(),
  updated_at_ms: z.int(),
})

export type LibrarySongAdmin = z.output<typeof librarySongAdminSchema>

export const librarySongListResponseSchema = z.object({
  items: z.array(librarySongAdminSchema),
  next_cursor: z.nullable(z.string()),
})

export type LibrarySongListResponse = z.output<typeof librarySongListResponseSchema>

export const LOOKUP_PROVIDERS = ["lrclib", "qq"] as const

export type LookupProvider = (typeof LOOKUP_PROVIDERS)[number]

export const lookupProviderSchema = z.enum(LOOKUP_PROVIDERS)

export const lookupCandidateSchema = z.object({
  title: z.string(),
  artist: z.string(),
  album: z.nullable(z.string()),
  language: z.nullable(z.string()),
  source_key: z.string(),
  lyrics: z.string(),
})

export type LookupCandidate = z.output<typeof lookupCandidateSchema>

/** POST /admin/songbook/lookup：在线歌词源的候选，最多 8 个。 */
export const lookupResponseSchema = z.object({
  provider: lookupProviderSchema,
  candidates: z.array(lookupCandidateSchema),
})

export type LookupResponse = z.output<typeof lookupResponseSchema>

/** 演唱识别复核的筛选：按可信状态；`any` 不过滤。 */
export const REVIEW_STATUSES = ["review", "none", "pending", "auto", "confirmed", "rejected", "any"] as const

export type ReviewStatus = (typeof REVIEW_STATUSES)[number]

export const reviewStatusSchema = z.enum(REVIEW_STATUSES)

export const reviewCandidateSchema = z.object({
  library_song_id: uuidSchema,
  title: z.string(),
  artist: z.string(),
  score: z.number(),
})

export type ReviewCandidate = z.output<typeof reviewCandidateSchema>

export const reviewItemSchema = z.object({
  /** 操作对象：PUT /admin/songbook/matches/{song_id}。 */
  song_id: uuidSchema,
  /** 合并到这一段演唱上的全部 song_id。 */
  song_ids: z.array(uuidSchema),
  session_id: uuidSchema,
  streamer_uid: z.string(),
  streamer_name: z.string(),
  session_title: z.string(),
  live_start_ms: z.int(),
  start_ms: z.int(),
  end_ms: z.int(),
  singing_ms: z.int(),
  performance_type: z.string(),
  announced_title: z.nullable(z.string()),
  needs_review: z.boolean(),
  source_count: z.int(),
  identification: identificationSchema,
  candidates: z.array(reviewCandidateSchema),
  /** 区间内的字幕按时间拼接，最多 2000 字符。 */
  asr_text: z.string(),
  asr_chars: z.int(),
})

export type ReviewItem = z.output<typeof reviewItemSchema>

export const reviewListResponseSchema = z.object({
  items: z.array(reviewItemSchema),
  next_cursor: z.nullable(z.string()),
})

export type ReviewListResponse = z.output<typeof reviewListResponseSchema>

/** PUT /admin/songbook/matches/{song_id} 的请求体，四选一。 */
export const matchActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm") }),
  z.object({ action: z.literal("correct"), library_song_id: uuidSchema }),
  z.object({ action: z.literal("reject") }),
  z.object({ action: z.literal("reset") }),
])

export type MatchAction = z.output<typeof matchActionSchema>

export const matchResultSchema = z.object({
  affected_song_ids: z.array(uuidSchema),
  identification: identificationSchema,
})

export type MatchResult = z.output<typeof matchResultSchema>

/** POST /admin/songbook/rescan 的重扫范围，三选一。 */
export const rescanScopeSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.literal("session"), session_id: uuidSchema }),
  z.object({ scope: z.literal("streamer"), streamer_uid: z.string() }),
  z.object({ scope: z.literal("all") }),
])

export type RescanScope = z.output<typeof rescanScopeSchema>

export const rescanResultSchema = z.object({
  queued: z.int(),
  processed: z.int(),
  remaining: z.int(),
})

export type RescanResult = z.output<typeof rescanResultSchema>

/* ==========================================================================
 * 主播「会唱歌单」（/api/v1/streamers/{uid}/repertoire 与管理接口）
 * ========================================================================== */

export const REPERTOIRE_SOURCES = ["manual", "import", "recognized"] as const
export type RepertoireSource = (typeof REPERTOIRE_SOURCES)[number]
export const repertoireSourceSchema = z.enum(REPERTOIRE_SOURCES)

export const REPERTOIRE_SORTS = ["default", "count", "recent", "title"] as const
export type RepertoireSort = (typeof REPERTOIRE_SORTS)[number]
export const repertoireSortSchema = z.enum(REPERTOIRE_SORTS)

export const REPERTOIRE_DISPLAY_MODES = ["all", "paginated"] as const
export type RepertoireDisplayMode = (typeof REPERTOIRE_DISPLAY_MODES)[number]
export const repertoireDisplayModeSchema = z.enum(REPERTOIRE_DISPLAY_MODES)

export const repertoireSettingsSchema = z.object({
  display_mode: repertoireDisplayModeSchema,
  page_size: z.int(),
})

export type RepertoireSettings = z.output<typeof repertoireSettingsSchema>

export const repertoireSettingsResponseSchema = repertoireSettingsSchema.extend({
  streamer_uid: z.string(),
})

export type RepertoireSettingsResponse = z.output<typeof repertoireSettingsResponseSchema>

const DEFAULT_REPERTOIRE_SETTINGS: RepertoireSettings = { display_mode: "all", page_size: 30 }

export const repertoireSongSchema = z.object({
  id: uuidSchema,
  streamer_uid: z.string(),
  library_song_id: uuidSchema.nullable(),
  title: z.string(),
  artist: z.string(),
  language: z.string().nullable(),
  tags: z.array(z.string()),
  remark: z.string(),
  clip_url: z.nullable(z.string()),
  featured: z.boolean(),
  source: repertoireSourceSchema,
  sing_count: z.int(),
  session_count: z.int(),
  first_sung_at_ms: z.nullable(z.int()),
  last_sung_at_ms: z.nullable(z.int()),
  created_at_ms: z.int(),
  updated_at_ms: z.int(),
})

export type RepertoireSong = z.output<typeof repertoireSongSchema>

export const repertoireListResponseSchema = z.object({
  streamer_uid: z.string(),
  total: z.int(),
  tags: z.array(z.string()),
  languages: z.array(z.string()),
  updated_at_ms: z.nullable(z.int()),
  settings: repertoireSettingsSchema.optional().default(DEFAULT_REPERTOIRE_SETTINGS),
  items: z.array(repertoireSongSchema),
})

export type RepertoireListResponse = z.output<typeof repertoireListResponseSchema>

export const repertoireAdminSongSchema = repertoireSongSchema.extend({
  hidden: z.boolean(),
})

export type RepertoireAdminSong = z.output<typeof repertoireAdminSongSchema>

export const repertoireAdminListResponseSchema = z.object({
  streamer_uid: z.string(),
  total: z.int(),
  active_count: z.int(),
  hidden_count: z.int(),
  recognized_count: z.int(),
  manual_count: z.int(),
  import_count: z.int(),
  tags: z.array(z.string()),
  settings: repertoireSettingsSchema.optional().default(DEFAULT_REPERTOIRE_SETTINGS),
  items: z.array(repertoireAdminSongSchema),
})

export type RepertoireAdminListResponse = z.output<typeof repertoireAdminListResponseSchema>

export const repertoireImportResultSchema = z.object({
  imported: z.int(),
  updated: z.int(),
  skipped: z.int(),
  invalid: z.int(),
  errors: z.array(z.string()),
  total: z.int(),
})

export type RepertoireImportResult = z.output<typeof repertoireImportResultSchema>

export const repertoireSyncResultSchema = z.object({
  added: z.int(),
  linked: z.int(),
  total: z.int(),
})

export type RepertoireSyncResult = z.output<typeof repertoireSyncResultSchema>
