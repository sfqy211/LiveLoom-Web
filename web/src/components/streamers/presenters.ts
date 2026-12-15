/**
 * 主播名录的展示规则：搜索结果怎么归类、场次怎么读、各种状态的文案。
 * 全部是纯函数，组件只负责把它们画出来。
 */
import { ApiError, type StreamerSummary } from "@/lib/api"

/** 搜索词的形态：去掉首尾空白，空串表示「不筛选」。 */
export function normalizeQuery(value: string): string | undefined {
  return value.trim() || undefined
}

/**
 * 把搜索词归成一类，用来给「没有找到」的提示换措辞：
 * 纯数字可能是 UID 也可能是直播间号，界面上不替访客猜死，写成「UID 或直播间号」。
 */
export type QueryKind = "empty" | "numeric" | "name"

export function classifyQuery(query: string | undefined): QueryKind {
  const value = query?.trim()
  if (!value) return "empty"
  return /^\d+$/.test(value) ? "numeric" : "name"
}

/** 名录里的一位主播该显示什么名字：空名字给一个占位，不出现空白行。 */
export function streamerName(streamer: StreamerSummary): string {
  return streamer.streamer_name.trim() || `UID ${streamer.streamer_uid}`
}

export function describeStreamerEmpty(query: string | undefined): string {
  switch (classifyQuery(query)) {
    case "numeric":
      return "没有主播用这个 UID 或直播间号。数字少一位、多一位都会查不到，可以核对之后再试。"
    case "name":
      return `没有名字里带「${query}」的主播。可以只输入名字里的两个字再试。`
    case "empty":
      return "还没有收录任何主播。有主播开播并且被录下来之后，这里会列出每一位和他录过的场次。"
  }
}

/** 名录取不到时按原因说明。和目录页同一套口径。 */
export function describeStreamerError(error: ApiError): { title: string; description: string } {
  switch (error.kind) {
    case "network":
      return {
        title: "连不上归档服务",
        description: "主播名录没能取回来。请检查网络连接，恢复之后重试即可。",
      }
    case "http":
      if (error.status === 502 || error.status === 503 || error.status === 504) {
        return {
          title: "归档服务暂时不可用",
          description: `服务返回了 HTTP ${error.status}，可能正在重启或负载过高。稍后重试通常就能恢复。`,
        }
      }
      return {
        title: "归档服务出了点问题",
        description: `服务返回了 HTTP ${error.status}。可以稍后重试；如果一直出现，就是服务端的问题，不是你的操作造成的。`,
      }
    case "invalid":
      return {
        title: "搜索词没有被接受",
        description: `归档服务判定这次请求的参数无效（HTTP ${error.status}）。清空搜索词再试一次。`,
      }
    case "missing":
      return {
        title: "主播名录接口不在了",
        description: `归档服务对名录请求返回了 HTTP ${error.status}。它可能正在升级，稍后重试。`,
      }
    case "parse":
      return {
        title: "主播数据读不懂",
        description: `归档服务返回的数据和预期的格式对不上（HTTP ${error.status}），多半是服务正在升级。稍后重试；如果持续出现，说明网页和服务的版本不一致。`,
      }
  }
}
