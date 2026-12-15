/**
 * URL 上 search 参数的读写方式。
 *
 * 路由默认用 JSON.parse / JSON.stringify 处理每一个值，于是一个看起来像数字的字符串
 * （主播 UID、直播间号、房间号都会是这样）会被写成 `?q="5050"`——引号进了地址栏，
 * 复制出去、贴回来都难看。本站的筛选条件全是标量字符串，没有嵌套对象，
 * 所以这里统一按纯字符串读写，URL 保持 `?q=5050`。
 *
 * 空值（undefined / null）直接丢掉，地址栏里不留 `?q=` 这样的空参数。
 */
export function parseSearch(searchStr: string): Record<string, string> {
  const params = new URLSearchParams(searchStr.startsWith("?") ? searchStr.slice(1) : searchStr)
  const result: Record<string, string> = {}
  for (const [key, value] of params) result[key] = value
  return result
}

export function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null) continue
    params.set(key, String(value))
  }
  const text = params.toString()
  return text ? `?${text}` : ""
}
