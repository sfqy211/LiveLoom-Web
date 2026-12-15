import type { StreamerSummary } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useState } from "react"
import { Link } from "@tanstack/react-router"
import { streamerName } from "./presenters"
import { formatCount, formatDay, formatDayLabel } from "@/lib/format"
import { Classification } from "./Classification"

export interface StreamerAvatarProps {
  streamer: Pick<StreamerSummary, "streamer_uid" | "streamer_name" | "avatar_url">
  /** 头像格子的尺寸档：列表用 lg，点名册里的小格子用 sm。 */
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
 * 主播头像。
 *
 * 归档里的头像是从 B 站房间信息抓来的外链：可能缺失、也可能失效。
 * 缺失或加载失败时退回首字方块——不留一个破图，也不让格子塌掉。
 * 头像本身不带信息（名字就在旁边），所以对读屏是装饰。
 */
export function StreamerAvatar({ streamer, size = "md", className }: StreamerAvatarProps) {
  const [failed, setFailed] = useState(false)
  const box = size === "sm" ? "size-9 rounded-xl text-footnote" : "size-12 rounded-2xl text-body"
  const name = streamerName(streamer as StreamerSummary)

  if (streamer.avatar_url && !failed) {
    return (
      <img
        src={streamer.avatar_url}
        alt=""
        aria-hidden="true"
        loading="lazy"
        decoding="async"
        // B 站 CDN 有防盗链：不带 referrer 才拿得到图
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

export interface StreamerTileProps {
  streamer: StreamerSummary
}

/** 卡片底部的一格数据：标签在上、数值在下，紧凑两行。 */
function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-label-tertiary">{label}</dt>
      <dd className="truncate text-footnote font-semibold tabular-nums text-label">{value}</dd>
    </div>
  )
}

/**
 * 名录里的一位主播，紧凑卡片。
 *
 * 版式照着参考图：左上头像，右侧名字与归属标签，底部分三格数据。
 * 尺寸是按「一屏看十几个」调的——头像 40px、字号 footnote 级、整卡不超过 96px 高。
 * 在播时头像加绿环，扫一眼就能看出谁在直播。
 */
export function StreamerTile({ streamer }: StreamerTileProps) {
  const name = streamerName(streamer)
  const lastLive = formatDayLabel(formatDay(streamer.last_live_start_ms))

  return (
    <li className="w-full sm:w-60">
      <Link
        to="/streamers/$uid"
        params={{ uid: streamer.streamer_uid }}
        title={name}
        className={cn(
          "flex h-full flex-col rounded-lg border bg-card px-2.5 py-2 transition-colors",
          "hover:border-tint/40 hover:bg-row-hover active:bg-row-active",
          streamer.live ? "border-success/35" : "border-border",
        )}
      >
        <div className="flex items-start gap-2">
          <span className={cn("shrink-0 rounded-md p-px", streamer.live && "ring-2 ring-success/60")}>
            <StreamerAvatar streamer={streamer} size="sm" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-footnote font-semibold leading-tight text-label">{name}</p>
            {/* 归属标签必须完整显示：min-w-0 会让它被压成「赛…」，
                这里改成 shrink-0 + 允许整块换行 */}
            <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5">
              <Classification
                org={streamer.org}
                division={streamer.division}
                aria-hidden="true"
                className="max-w-full"
              />
              {streamer.live ? (
                <span className="flex shrink-0 items-center gap-0.5 whitespace-nowrap text-caption text-success">
                  <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                  直播中
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <dl className="mt-auto grid grid-cols-3 gap-1.5 border-t border-border pt-1.5">
          <Metric label="场次" value={formatCount(streamer.session_count)} />
          <Metric label="事件" value={formatCount(streamer.event_count)} />
          <Metric label="最近" value={lastLive} />
        </dl>
      </Link>
    </li>
  )
}

/**
 * 一组主播的卡片。用 flex-wrap + 固定卡片宽度，而不是固定列数的网格：
 *
 * 分组之后每组往往只有一两个人，固定列网格会让一行里只填一格、剩下全是空槽，
 * 看起来像表格塌了。flex-wrap 下人少就少占宽度，人多自然铺满多行。
 */
export function StreamerTileGrid({ streamers }: { streamers: StreamerSummary[] }) {
  return (
    <ul
      role="list"
      className="flex flex-wrap gap-1.5"
    >
      {streamers.map((streamer) => (
        <StreamerTile key={streamer.streamer_uid} streamer={streamer} />
      ))}
    </ul>
  )
}
