/**
 * 首页的文案。图表本身不再做任何解读，这里只剩错误说明和搜索框的提示语。
 */
import { ApiError } from "@/lib/api"

/** 统计区取不到时按原因说明。和目录页同一套口径，首页只有一处取数。 */
export function describeOverviewError(error: ApiError): { title: string; description: string } {
  switch (error.kind) {
    case "network":
      return {
        title: "连不上归档服务",
        description: "统计数据没能取回来。请检查网络连接，恢复之后重试即可。",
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
        title: "统计请求没有被接受",
        description: `归档服务判定这次请求无效（HTTP ${error.status}）。刷新页面通常就能恢复。`,
      }
    case "missing":
      return {
        title: "统计接口不在了",
        description: `归档服务对统计请求返回了 HTTP ${error.status}。它可能正在升级，稍后重试。`,
      }
    case "parse":
      return {
        title: "统计数据读不懂",
        description: `归档服务返回的数据和预期的格式对不上（HTTP ${error.status}），多半是服务正在升级。稍后重试；如果持续出现，说明网页和服务的版本不一致。`,
      }
  }
}
