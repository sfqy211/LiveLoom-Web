/**
 * 测试用的 QueryClient：不重试、重试延迟压到 1ms。
 *
 * 页面测试要断言「出错 → 重试 → 恢复」这条路径，所以不能重试成功，
 * 也不能因为默认退避让用例等上几秒。
 */
import { QueryClient } from "@tanstack/react-query"

export function newQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 1 } } })
}
