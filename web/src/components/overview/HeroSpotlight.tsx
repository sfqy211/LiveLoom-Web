import { StreamerAvatar } from "@/components/streamers/StreamerAvatar"
import type { Overview } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Link } from "@tanstack/react-router"
import { Radio } from "lucide-react"
import { useState, type ReactNode } from "react"
import { MiniSparkline } from "./MiniSparkline"
import type { HeroItem } from "./presenters"

export interface HeroSpotlightProps {
  items: readonly HeroItem[]
  overview: Overview | undefined
  isPending: boolean
  hasRecent?: boolean
  onClearRecent?: () => void
}

function HeroDestination({
  item,
  className,
  children,
}: {
  item: HeroItem
  className?: string
  children: ReactNode
}) {
  if (item.sessionId) {
    return (
      <Link
        to="/sessions/$sessionId"
        params={{ sessionId: item.sessionId }}
        className={className}
      >
        {children}
      </Link>
    )
  }
  return (
    <Link
      to="/streamers/$uid"
      params={{ uid: item.streamerUid }}
      search={{ range: "30" }}
      className={className}
    >
      {children}
    </Link>
  )
}

/**
 * 方案 B · 通栏柔焦沉浸式焦点舞台。
 * 使用 `.immersive-stage` 无缝延伸到半透明 TopBar 后方，底部柔和溶入页面底色。
 */
export function HeroSpotlight({
  items,
  overview,
  isPending,
  hasRecent = false,
  onClearRecent,
}: HeroSpotlightProps) {
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [failedUrls, setFailedUrls] = useState<Readonly<Record<string, boolean>>>({})

  const activeIndex = items.length > 0 ? Math.min(selectedIndex, items.length - 1) : 0
  const active = items[activeIndex] ?? null

  const backdropUrl = active ? active.coverUrl || active.avatarUrl : null
  const showBackdrop = Boolean(backdropUrl && !failedUrls[backdropUrl])

  const cardCoverUrl = active?.coverUrl ?? null
  const showCardCover = Boolean(cardCoverUrl && !failedUrls[cardCoverUrl])

  const markFailed = (url: string) => {
    setFailedUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }))
  }

  const totals = overview?.totals
  const sparkValues = overview ? overview.window.buckets.map((bucket) => bucket.events) : []
  const hasSparkline = sparkValues.length >= 2 && sparkValues.some((value) => value > 0)

  return (
    <section className="immersive-stage" aria-label="焦点直播">
      <div className="immersive-stage__backdrop" aria-hidden="true">
        {showBackdrop && backdropUrl ? (
          <img
            src={backdropUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => markFailed(backdropUrl)}
          />
        ) : null}
      </div>
      <div className="immersive-stage__veil" aria-hidden="true" />

      <div className="mx-auto w-full max-w-[1440px] px-4 pb-8 pt-6 sm:px-6 sm:pb-10 sm:pt-10">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(20rem,0.9fr)] lg:items-center lg:gap-10">
          {/* 左栏：语义 h1 + 焦点标题 + 主播归属与操作 + 单行轻遥测 */}
          <div className="flex min-w-0 flex-col gap-4 sm:gap-5">
            <h1 className="sr-only">按主播找回每一场直播</h1>

            {active ? (
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="eyebrow inline-flex items-center gap-2 text-label-secondary">
                    {active.live ? (
                      <span className="size-1.5 rounded-full bg-tint-fill" aria-hidden="true" />
                    ) : null}
                    {active.reason === "recent" ? (
                      <span>
                        最近看过
                        {active.live
                          ? ` · 直播中${active.onlinePeak !== null && active.onlinePeak > 0 ? ` · ${formatCount(active.onlinePeak)} 在看` : ""}`
                          : ""}
                      </span>
                    ) : active.reason === "favorite" ? (
                      <span>
                        已收藏
                        {active.live
                          ? ` · 直播中${active.onlinePeak !== null && active.onlinePeak > 0 ? ` · ${formatCount(active.onlinePeak)} 在看` : ""}`
                          : ""}
                      </span>
                    ) : active.live ? (
                      <span>
                        此刻最热
                        {active.onlinePeak !== null && active.onlinePeak > 0
                          ? ` · ${formatCount(active.onlinePeak)} 在看`
                          : ""}
                      </span>
                    ) : (
                      <span>近期热门场次</span>
                    )}
                  </p>
                  {active.reason === "recent" && hasRecent && onClearRecent ? (
                    <button
                      type="button"
                      onClick={onClearRecent}
                      className="cursor-pointer rounded-sm text-caption text-label-tertiary transition-colors hover:text-label focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    >
                      清除记录
                    </button>
                  ) : null}
                </div>

                <HeroDestination
                  item={active}
                  className="block rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
                >
                  <span className="line-clamp-2 text-title-2 font-bold tracking-tight text-label transition-colors hover:text-tint sm:text-large-title">
                    {active.title}
                  </span>
                </HeroDestination>
              </div>
            ) : isPending ? (
              <div className="flex flex-col gap-2.5" aria-hidden="true">
                <div className="h-4 w-32 animate-pulse rounded-md bg-label/10" />
                <div className="h-9 w-4/5 animate-pulse rounded-lg bg-label/10 sm:h-11" />
                <div className="h-9 w-3/5 animate-pulse rounded-lg bg-label/10 sm:hidden" />
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <p className="eyebrow text-label-secondary">万象台归档</p>
                <p className="text-title-2 font-bold tracking-tight text-label sm:text-large-title">
                  按主播找回每一场直播
                </p>
              </div>
            )}

            {/* 主播归属与直达操作 */}
            {active ? (
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to="/streamers/$uid"
                  params={{ uid: active.streamerUid }}
                  search={{ range: "30" }}
                  className="inline-flex min-w-0 items-center gap-2 rounded-md pr-1 text-subhead font-medium text-label transition-colors hover:text-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  <StreamerAvatar src={active.avatarUrl} className="size-6 rounded-full" />
                  <span className="truncate">{active.streamerName}</span>
                </Link>
                <HeroDestination
                  item={active}
                  className="inline-flex items-center rounded-md bg-tint-fill px-4 py-1.5 text-footnote font-medium text-tint-foreground shadow-xs transition hover:brightness-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {active.sessionId ? "查看场次" : "进入主页"}
                </HeroDestination>
              </div>
            ) : isPending ? (
              <div className="h-8 w-44 animate-pulse rounded-md bg-label/10" aria-hidden="true" />
            ) : null}

            {/* 单行静默遥测条 */}
            {totals ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-footnote text-label-secondary">
                <span className="tabular-nums">
                  {formatCount(totals.streamers)} 位主播 · {formatCount(totals.chats)} 条弹幕 ·{" "}
                  {formatCount(totals.live_sessions)} 场在播
                </span>
                {hasSparkline ? (
                  <MiniSparkline values={sparkValues} width={68} height={18} />
                ) : null}
              </div>
            ) : isPending ? (
              <div className="h-4 w-56 animate-pulse rounded-md bg-label/10" aria-hidden="true" />
            ) : null}
          </div>

          {/* 右栏：16:9 焦点预览卡 + 底部切换短线 */}
          <div className="flex min-w-0 flex-col gap-3">
            {active ? (
              <>
                <HeroDestination
                  item={active}
                  className="group relative block aspect-video w-full overflow-hidden rounded-xl border border-separator bg-card shadow-float focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  {showCardCover && cardCoverUrl ? (
                    <img
                      src={cardCoverUrl}
                      alt={active.title}
                      referrerPolicy="no-referrer"
                      onError={() => markFailed(cardCoverUrl)}
                      className="size-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div
                      aria-hidden="true"
                      className="relative flex size-full items-center justify-center overflow-hidden bg-gradient-to-br from-[#2a1720] via-[#1b1820] to-[#121215]"
                    >
                      <div className="absolute -right-8 -top-8 size-44 rounded-full bg-tint-fill/18 blur-3xl" />
                      <div className="relative flex flex-col items-center gap-2.5 px-6 text-center">
                        <StreamerAvatar
                          src={active.avatarUrl}
                          size="lg"
                          className="size-14 rounded-full ring-2 ring-white/15"
                        />
                        <span className="line-clamp-1 text-subhead font-semibold text-white/90">
                          {active.streamerName}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 左上角状态胶囊 */}
                  <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2">
                    {active.live ? (
                      <span className="live-pulse-pill">
                        <span className="size-1.5 rounded-full bg-white" aria-hidden="true" />
                        直播中
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-black/58 px-2 py-0.5 text-caption font-medium text-white backdrop-blur-md">
                        <Radio className="size-3" aria-hidden="true" />
                        近期归档
                      </span>
                    )}
                  </div>

                  {/* 底部暗角渐变 + 主播信息 */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/82 via-black/38 to-transparent px-3.5 pb-3 pt-10">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <StreamerAvatar
                          src={active.avatarUrl}
                          className="size-7 rounded-full ring-1 ring-white/25"
                        />
                        <span className="truncate text-subhead font-semibold text-white">
                          {active.streamerName}
                        </span>
                      </div>
                      <span className="shrink-0 text-caption tabular-nums text-white/80">
                        {active.live && active.onlinePeak !== null && active.onlinePeak > 0
                          ? `${formatCount(active.onlinePeak)} 在看`
                          : `${formatCount(active.eventCount)} 事件`}
                      </span>
                    </div>
                  </div>
                </HeroDestination>

                {items.length > 1 ? (
                  <div
                    role="group"
                    aria-label="切换焦点场次"
                    className="flex items-center justify-end gap-1.5 pr-1"
                  >
                    {items.map((item, index) => {
                      const isActive = index === activeIndex
                      return (
                        <button
                          key={item.key}
                          type="button"
                          aria-label={`切换到 ${item.streamerName}：${item.title}`}
                          aria-pressed={isActive}
                          onClick={() => setSelectedIndex(index)}
                          className={cn(
                            "h-1.5 rounded-sm transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                            isActive
                              ? "w-7 bg-tint-fill"
                              : "w-3.5 bg-label/25 hover:bg-label/45",
                          )}
                        />
                      )
                    })}
                  </div>
                ) : null}
              </>
            ) : isPending ? (
              <div
                aria-hidden="true"
                className="aspect-video w-full animate-pulse rounded-xl border border-separator bg-card"
              />
            ) : null}
          </div>
        </div>
      </div>
    </section>
  )
}
