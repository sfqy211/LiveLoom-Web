/** 主播名下的三个页面（页签）。场次就是主播详情页本身。 */
export type StreamerTab = "sessions" | "songs" | "schedule"

/** 加载骨架里隐藏的 h1 文案，和页签一一对应。 */
export const STREAMER_TAB_TITLES: Record<StreamerTab, string> = {
  sessions: "主播详情",
  songs: "歌单",
  schedule: "日程",
}
