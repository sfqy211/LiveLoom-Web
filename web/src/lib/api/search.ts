/**
 * 路由上的入参校验。URL 是外人可以随手改的，所以这里的原则是「非法输入降级成默认值，绝不抛错」：
 * 坏掉的筛选条件被丢掉，页面回到无筛选状态，而不是把访客挡在一个报错页外面。
 */
import { fromDateInput } from "@/lib/format"
import { z } from "zod"
import { categorySchema, uuidSchema } from "./schemas"

/**
 * 路由默认用 JSON.parse 读 search 值："433351" 会变成 number、"true" 变成 boolean。
 * 手敲或转贴的链接里这些写法都可能出现，所以标量一律先转回字符串。
 */
const searchScalar = z
  .union([z.string(), z.number(), z.boolean()])
  .transform((value) => value.toString().trim())

const daySchema = searchScalar.refine((day) => fromDateInput(day) !== undefined)

/**
 * 主播名录页的条件。
 * `q` 是搜索框里的原文（名字 / UID / 直播间号都行）；`org` / `division` / `scope` 是归属筛选。
 * 名录本身不承载单人视图，所以没有「锁定某一位」的参数。
 */
export const streamersSearchSchema = z
  .object({
    q: searchScalar.refine((value) => value.length > 0).optional().catch(undefined),
    /** 只看这个社团。 */
    org: searchScalar.refine((value) => value.length > 0).optional().catch(undefined),
    /** 只看这个分区。 */
    division: searchScalar.refine((value) => value.length > 0).optional().catch(undefined),
    /** `unclassified`：只看没有社团的主播。 */
    scope: z.literal("unclassified").optional().catch(undefined),
  })
  .catch({})

export type StreamersSearch = z.output<typeof streamersSearchSchema>

/**
 * 主播详情页的条件：快捷时间段、自定义起止日、单日和页码。
 * 非法值一律降级成默认（近 30 天、第 1 页），不把访客挡在报错页外面。
 */
const RANGE_VALUES = ["7", "30"] as const

export const streamerDetailSearchSchema = z
  .object({
    range: z.enum(RANGE_VALUES).optional().catch(undefined),
    session: uuidSchema.optional().catch(undefined),
    category: categorySchema.optional().catch(undefined),
    day: daySchema.optional().catch(undefined),
    from: daySchema.optional().catch(undefined),
    to: daySchema.optional().catch(undefined),
    page: z
      .union([z.string(), z.number()])
      .transform((value) => Number(value))
      .refine((value) => Number.isInteger(value) && value > 0)
      .optional()
      .catch(undefined),
  })
  .catch({})

export type StreamerDetailSearch = z.output<typeof streamerDetailSearchSchema>

/** 路径里的主播 UID。B 站的 UID 是纯数字；其余一律当作找不到。 */
export function parseStreamerUid(value: string): string | null {
  return /^\d{1,20}$/.test(value) ? value : null
}

/** 场次详情页的栏目筛选。非法分类被丢弃，后端会按「全部栏目」返回。 */
export const sessionSearchSchema = z
  .object({
    category: categorySchema.optional().catch(undefined),
  })
  .catch({})

export type SessionSearch = z.output<typeof sessionSearchSchema>

/** 路径里的场次 ID：合法 UUID 返回小写规范形式，其余返回 null（交给路由渲染 404）。 */
export function parseSessionId(value: string): string | null {
  return uuidSchema.safeParse(value).success ? value.toLowerCase() : null
}
