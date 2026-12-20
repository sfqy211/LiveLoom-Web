/**
 * 名录的分组规则：社团 → 分区 → 主播。纯函数，单独放一个文件好测。
 */
import type { StreamerSummary } from "@/lib/api"
import { UNSORTED_ORG_LABEL } from "./classification-copy"

/** 一个分区，或者「这个社团下没有分区」的那一堆。 */
export interface DivisionGroup {
  /** 分区名；null 表示这个社团没有细分（直接挂在社团下面）。 */
  name: string | null
  streamers: StreamerSummary[]
}

/** 一个社团：自己带一组主播，或者拆成若干分区。 */
export interface OrgGroup {
  /** 社团名；null 表示「个人势/其他社团」。 */
  name: string | null
  /** 社团直属的主播（没有分区的那些）。 */
  direct: StreamerSummary[]
  divisions: DivisionGroup[]
  /** 这一组一共多少人，用来在折叠时显示数量。 */
  total: number
}

/**
 * 把名录按「社团 → 分区」分组。
 *
 * 两种形态都支持：
 * - 社团里有人没填分区：这些直接挂在社团下面（`direct`）；
 * - 社团里所有人都填了分区：`direct` 为空，只显示分区。
 *
 * 没有社团（org 为 null）的主播归为「个人势/其他社团」，同样可以有分区，
 * 和普通社团走同一条路径，只是标题写成「个人势/其他社团」。
 */
export function groupStreamers(streamers: readonly StreamerSummary[]): OrgGroup[] {
  const byOrg = new Map<string | null, Map<string | null, StreamerSummary[]>>()

  for (const streamer of streamers) {
    const org = streamer.org?.trim() || null
    const division = streamer.division?.trim() || null
    let divisions = byOrg.get(org)
    if (!divisions) {
      divisions = new Map()
      byOrg.set(org, divisions)
    }
    const list = divisions.get(division)
    if (list) list.push(streamer)
    else divisions.set(division, [streamer])
  }

  return [...byOrg.entries()]
    .map(([name, divisions]) => {
      const direct = divisions.get(null) ?? []
      const named: DivisionGroup[] = [...divisions.entries()]
        .filter(([division]) => division !== null)
        .map(([division, list]) => ({ name: division, streamers: list }))
        // 分区按名字排，找起来稳定；不按人数排，否则每次人数一变顺序就跳
        .sort((a, b) => a.name!.localeCompare(b.name!, "zh-CN"))
      return {
        name,
        direct,
        divisions: named,
        total: direct.length + named.reduce((sum, group) => sum + group.streamers.length, 0),
      }
    })
    // 有名字的社团在前、按名字排；个人势/其他社团永远垫底
    .sort((a, b) => {
      if (a.name === null) return 1
      if (b.name === null) return -1
      return a.name.localeCompare(b.name, "zh-CN")
    })
}

/** 分组标题：没有社团的分组统一显示「个人势/其他社团」。 */
export function orgLabel(name: string | null): string {
  return name ?? UNSORTED_ORG_LABEL
}
