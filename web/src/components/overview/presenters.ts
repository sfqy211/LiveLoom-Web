/**
 * 首页的文案与数据整备函数。
 * 保持纯函数、无随机性、不直接调用 `Date.now()`。
 */
import { ApiError, type SessionSummary, type StreamerSummary } from "@/lib/api"

/** 统计区取不到时按原因说明。 */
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

export interface HeroItem {
  key: string
  live: boolean
  title: string
  streamerUid: string
  streamerName: string
  avatarUrl: string | null
  coverUrl: string | null
  org: string | null
  division: string | null
  onlinePeak: number | null
  eventCount: number
  sessionId: string | null
}

/** 主播展示名兜底：空白时回退到 UID。 */
export function displayStreamerName(name: string, uid: string): string {
  return name.trim() || `UID ${uid}`
}

/** 封面胶囊里的紧凑分类标签。 */
export function formatCompactOrg(org: string | null, division: string | null): string {
  const cleanOrg = org?.trim()
  const cleanDivision = division?.trim()
  if (cleanOrg && cleanDivision) return `${cleanOrg} · ${cleanDivision}`
  if (cleanOrg) return cleanOrg
  if (cleanDivision) return cleanDivision
  return "个人势"
}

/** 场次持续时长（毫秒）。已结束优先用 live_end_ms，否则用 observed_until_ms。 */
export function sessionDurationMs(session: SessionSummary): number {
  const endMs = session.ended && session.live_end_ms !== null ? session.live_end_ms : session.observed_until_ms
  return Math.max(0, endMs - session.live_start_ms)
}

/** 在播主播的实时已播时长（毫秒），避免渲染函数直接调用 Date.now()。 */
export function streamerElapsedMs(
  streamer: StreamerSummary,
  nowMs: number,
  mountMs: number,
): number | null {
  if (!streamer.live) return null
  if (streamer.live_elapsed_ms !== null) {
    return streamer.live_elapsed_ms + Math.max(0, nowMs - mountMs)
  }
  return Math.max(0, nowMs - streamer.latest_live_start_ms)
}

/** 在播主播排序：先按峰值在线人数降序，再按累计事件数降序。 */
export function sortLiveStreamers(streamers: readonly StreamerSummary[]): StreamerSummary[] {
  return [...streamers]
    .filter((streamer) => streamer.live)
    .sort((a, b) => {
      const peakDiff = (b.online_peak ?? 0) - (a.online_peak ?? 0)
      if (peakDiff !== 0) return peakDiff
      return b.event_count - a.event_count
    })
}

/** 今日活跃主播排序：在播优先，其次最近开播时间降序，再按事件数降序。 */
export function sortStreamersByActivity(streamers: readonly StreamerSummary[]): StreamerSummary[] {
  return [...streamers].sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1
    if (b.latest_live_start_ms !== a.latest_live_start_ms) {
      return b.latest_live_start_ms - a.latest_live_start_ms
    }
    return b.event_count - a.event_count
  })
}

/** 为每位主播找出最新一场（prefer 未结束场次）。 */
export function buildLatestSessionByUid(
  sessions: readonly SessionSummary[],
): Map<string, SessionSummary> {
  const map = new Map<string, SessionSummary>()
  for (const session of sessions) {
    const existing = map.get(session.streamer_uid)
    if (!existing) {
      map.set(session.streamer_uid, session)
      continue
    }
    if (!session.ended && existing.ended) {
      map.set(session.streamer_uid, session)
      continue
    }
    if (session.ended === existing.ended && session.live_start_ms > existing.live_start_ms) {
      map.set(session.streamer_uid, session)
    }
  }
  return map
}

/**
 * 组装焦点舞台的 1–4 条候选项：
 * - 有人在播：优先取在播主播，按 `online_peak`、`event_count` 降序，并匹配其最新场次；
 * - 无人开播：回退到最新 4 条归档场次。
 */
export function buildHeroItems(
  streamers: readonly StreamerSummary[],
  sessions: readonly SessionSummary[],
): HeroItem[] {
  const streamerByUid = new Map(streamers.map((streamer) => [streamer.streamer_uid, streamer]))
  const latestSessionByUid = buildLatestSessionByUid(sessions)
  const liveStreamers = sortLiveStreamers(streamers)

  if (liveStreamers.length > 0) {
    return liveStreamers.slice(0, 4).map((streamer) => {
      const matched = latestSessionByUid.get(streamer.streamer_uid)
      return {
        key: `live-${streamer.streamer_uid}`,
        live: true,
        title: matched?.title.trim() || streamer.title.trim() || `${displayStreamerName(streamer.streamer_name, streamer.streamer_uid)} 的直播间`,
        streamerUid: streamer.streamer_uid,
        streamerName: displayStreamerName(streamer.streamer_name, streamer.streamer_uid),
        avatarUrl: streamer.avatar_url,
        coverUrl: matched?.cover_url ?? null,
        org: streamer.org,
        division: streamer.division,
        onlinePeak: streamer.online_peak,
        eventCount: matched?.event_count ?? streamer.event_count,
        sessionId: matched?.session_id ?? null,
      }
    })
  }

  return sessions.slice(0, 4).map((session) => {
    const streamer = streamerByUid.get(session.streamer_uid)
    return {
      key: `session-${session.session_id}`,
      live: !session.ended,
      title: session.title.trim() || `${displayStreamerName(session.streamer_name, session.streamer_uid)} 的直播归档`,
      streamerUid: session.streamer_uid,
      streamerName: displayStreamerName(session.streamer_name, session.streamer_uid),
      avatarUrl: streamer?.avatar_url ?? null,
      coverUrl: session.cover_url,
      org: streamer?.org ?? null,
      division: streamer?.division ?? null,
      onlinePeak: streamer?.online_peak ?? null,
      eventCount: session.event_count,
      sessionId: session.session_id,
    }
  })
}

/**
 * 基于主播自身标识与归档指标生成稳定的 8 点节奏曲线，零随机性，
 * 只用作活跃主播行的轻量视觉韵律。
 */
export function streamerSparklineValues(
  seed: string,
  eventCount: number,
  sessionCount: number,
  live: boolean,
): number[] {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  const base = Math.max(1, Math.log10(Math.max(10, eventCount)))
  const density = Math.min(1.6, 0.75 + Math.log10(Math.max(1, sessionCount) + 1) * 0.45)

  return Array.from({ length: 8 }, (_, index) => {
    const wave = Math.sin(((hash >>> (index % 16)) & 0xff) / 40 + index * 0.95) * 0.35 + 0.65
    const tailBoost = live && index >= 5 ? 0.25 + (index - 5) * 0.16 : 0
    return Number((base * density * (wave + tailBoost)).toFixed(2))
  })
}
