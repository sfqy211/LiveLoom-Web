import type { StreamerSummary } from "@/lib/api"
import { cn } from "@/lib/utils"
import { Link } from "@tanstack/react-router"
import { Film } from "lucide-react"
import { useEffect, useState } from "react"
import { formatCount, formatDayLabel } from "@/lib/format"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { Classification } from "./Classification"
import { streamerName } from "./presenters"

export interface StreamerAvatarProps {
  streamer: Pick<StreamerSummary, "streamer_uid" | "streamer_name" | "avatar_url">
  /** 尺寸档：详情页用 md，小角落用 sm。 */
  size?: "sm" | "md"
  className?: string
}

/** 名字的首字：中文取第一个字，拉丁取首字母（大写）。 */
function initial(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return "?"
  const first = Array.from(trimmed)[0] ?? "?"
  return /[a-z]/i.test(first) ? first.toUpperCase() : first
}

/**
 * 主播头像。归档里的头像是从 B 站房间信息抓来的外链：
 * 可能缺失、也可能失效，缺失或失败时退回首字方块。
 */
export function StreamerAvatar({ streamer, size = "md", className }: StreamerAvatarProps) {
  const [failed, setFailed] = useState(false)
  const box = size === "sm" ? "size-9 rounded-lg text-footnote" : "size-12 rounded-xl text-body"
  const name = streamerName(streamer as StreamerSummary)

  if (streamer.avatar_url && !failed) {
    return (
      <img
        src={streamer.avatar_url}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn("shrink-0 object-cover", box, className)}
      />
    )
  }

  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid shrink-0 place-items-center bg-fill/70 font-medium text-label-secondary",
        box,
        className,
      )}
    >
      {initial(name)}
    </span>
  )
}

/**
 * 卡片上的两种时间：
 * - 在播：从服务端给的「已播毫秒」起跳，每 30 秒本地加一次；
 * - 下播：距最近一次开播过了多久。
 *
 * 都不对后端轮询——两者都是纯时间推算，服务端给一次基准就够。
 * `Date.now()` 只在挂载和定时器里读，不在渲染期间读（React 纯度要求）。
 */
function useTimes(live: boolean, liveElapsedMs: number | null, lastStartMs: number) {
  // mountedAt 同时充当「现在」的基准：渲染期间只用这个 state，不碰 Date.now
  const [mountedAt] = useState(() => Date.now())
  const [now, setNow] = useState(mountedAt)
  // 在播时 30 秒一跳；下播时「距上次」精确到分钟即可，60 秒一跳
  const interval = live ? 30_000 : 60_000
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval)
    return () => window.clearInterval(timer)
  }, [interval])

  // 服务端给的基准已经是「已播毫秒」，本地只往上加；负数说明数据异常，按 0 处理
  const elapsed = liveElapsedMs === null ? null : Math.max(0, liveElapsedMs + (now - mountedAt))
  return { elapsed, sinceLast: Math.max(0, now - lastStartMs) }
}

/** 卡片封面：最近一场的封面；没有就退到一块极简的占位。 */
function Cover({ streamer }: { streamer: StreamerSummary }) {
  const [failed, setFailed] = useState(false)
  if (!streamer.cover_url || failed) {
    return (
      <div className="grid size-full place-items-center bg-fill/60 text-label-disabled">
        <Film className="size-5" aria-hidden="true" />
      </div>
    )
  }
  return (
    <img
      src={streamer.cover_url}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="size-full object-cover"
    />
  )
}

/**
 * 时长的紧凑写法：`04:55:47`。
 *
 * 参考图的样式。超过一天时写成 `2天 04:55`——「3 天 14 小时」这种中文写法
 * 在表格里太占宽度，而且和 `04:55:47` 的节奏不一致。
 */
function clockSpan(ms: number): string {
  const total = Math.floor(ms / 1000)
  const days = Math.floor(total / 86_400)
  const hours = Math.floor((total % 86_400) / 3_600)
  const minutes = Math.floor((total % 3_600) / 60)
  const seconds = total % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  if (days > 0) return `${days}天 ${pad(hours)}:${pad(minutes)}`
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
}

export interface StreamerTileProps {
  streamer: StreamerSummary
}

/**
 * 名录里的一位主播，照参考图的版式：左封面、右名字与归属标签，底部一排数据。
 *
 * 三格数字各有口径：
 * - 场次：归档里这一位的总场次；
 * - 在播显示在线峰值，下播显示最近一次开播日期；
 * - 在播显示已播时长（本地往上走），下播显示距上次开播多久。
 */
export function StreamerTile({ streamer }: StreamerTileProps) {
  const name = streamerName(streamer)
  const { elapsed, sinceLast } = useTimes(
    streamer.live,
    streamer.live_elapsed_ms,
    streamer.latest_live_start_ms,
  )
  const lastSeen = formatDayLabel(formatArchiveDay(streamer.latest_live_start_ms))

  const timeLabel = streamer.live ? "开播时长" : "距上次"
  const timeValue = streamer.live
    ? elapsed === null
      ? "—"
      : clockSpan(elapsed)
    : sinceLast < 60_000
      ? "刚刚"
      : clockSpan(sinceLast)

  return (
    <li className="w-full">
      <Link
        to="/streamers/$uid"
        params={{ uid: streamer.streamer_uid }}
        title={name}
        className={cn(
          "flex h-full flex-col rounded-lg border bg-card transition-colors",
          "hover:border-tint/45",
          streamer.live ? "border-success/40" : "border-border",
        )}
      >
        <div className="flex gap-2 p-2">
          <span className="relative size-16 shrink-0 overflow-hidden rounded-md bg-fill">
            <Cover streamer={streamer} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col">
            {/* 名字一行；直播状态放这一行的最右，标签压到最小一档 */}
            <p className="flex items-start gap-1">
              <span className="min-w-0 flex-1 truncate text-footnote font-semibold leading-tight text-label">
                {name}
              </span>
              <span
                className={cn(
                  "mt-px shrink-0 rounded-sm px-1 py-px text-[10px] leading-tight",
                  streamer.live
                    ? "bg-success/15 font-medium text-success"
                    : "text-label-tertiary",
                )}
              >
                {streamer.live ? "直播中" : "未开播"}
              </span>
            </p>
            <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
              <Classification
                org={streamer.org}
                division={streamer.division}
                aria-hidden="true"
                className="max-w-full"
                size="xs"
              />
            </p>
            <p className="mt-auto truncate text-caption text-label-tertiary">
              {streamer.title.trim() || "未填写标题的直播"}
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-3 gap-1 border-t border-border px-2 py-1.5">
          <div className="min-w-0">
            <dt className="text-[10px] text-label-tertiary">场次</dt>
            <dd className="truncate text-footnote font-semibold tabular-nums text-label">
              {formatCount(streamer.session_count)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] text-label-tertiary">{streamer.live ? "在线" : "最近"}</dt>
            <dd className="truncate text-footnote font-semibold tabular-nums text-label">
              {streamer.live
                ? streamer.online_peak === null
                  ? "—"
                  : formatCount(streamer.online_peak)
                : lastSeen}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[10px] text-label-tertiary">{timeLabel}</dt>
            <dd className="truncate text-footnote font-semibold tabular-nums text-label">
              {timeValue}
            </dd>
          </div>
        </dl>
      </Link>
    </li>
  )
}

/**
 * 一组主播的卡片网格。
 *
 * `auto-fill` + 17rem：宽屏一行 6 个左右，窄屏自动降列。用 auto-fill 而不是
 * 固定列数——分组后每组人数差别很大，固定列会让只有一两个人的组留下整排空槽。
 */
export function StreamerTileGrid({ streamers }: { streamers: StreamerSummary[] }) {
  return (
    <ul role="list" className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-1.5">
      {streamers.map((streamer) => (
        <StreamerTile key={streamer.streamer_uid} streamer={streamer} />
      ))}
    </ul>
  )
}
