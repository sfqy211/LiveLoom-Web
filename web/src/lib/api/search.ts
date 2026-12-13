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

/** 首页的筛选条件。空白的主播名等同于没填。 */
export const directorySearchSchema = z
  .object({
    streamer: searchScalar.refine((value) => value.length > 0).optional().catch(undefined),
    date: daySchema.optional().catch(undefined),
  })
  // search 整个不是对象（被手改成数组、null 之类）时退回无筛选
  .catch({})

export type DirectorySearch = z.output<typeof directorySearchSchema>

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
