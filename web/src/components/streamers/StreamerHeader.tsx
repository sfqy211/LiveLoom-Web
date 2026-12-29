import {
  ChromeButton,
  ChromeLink,
  PageContainer,
  StateView,
  TopBar,
} from "@/components/glass"
import { ApiError, type StreamerProfile } from "@/lib/api"
import { formatCount, formatDayLabel } from "@/lib/format"
import { cn } from "@/lib/utils"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { ChevronLeft, RotateCcw, Star } from "lucide-react"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { toggleFavorite, useFavorites } from "@/lib/favorites"
import { Classification } from "./Classification"
import { describeClassification } from "./classification-copy"
import { describeStreamerError } from "./presenters"
import { StreamerAvatar } from "./StreamerAvatar"
import { STREAMER_TAB_TITLES, type StreamerTab } from "./streamer-tabs"

const TAB_ROUTES = {
  sessions: "/streamers/$uid",
  songs: "/streamers/$uid/songs",
  schedule: "/streamers/$uid/schedule",
} as const

const TABS: ReadonlyArray<{ value: StreamerTab; label: string }> = [
  { value: "sessions", label: "场次" },
  { value: "songs", label: "歌单" },
  { value: "schedule", label: "日程" },
]

/** 资料加载期间的骨架：保留这一页唯一的 h1，读屏软件在加载完成前就知道当前在哪一页。 */
export function StreamerLoading({ tab }: { tab: StreamerTab }) {
  return (
    <>
      <h1 className="sr-only">{STREAMER_TAB_TITLES[tab]}</h1>
      <StateView state="loading" rows={5} />
    </>
  )
}

function Meta({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-baseline gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="text-label-tertiary">
        ·
      </span>
      {children}
    </span>
  )
}

export interface ProfileHeaderProps {
  streamer: StreamerProfile
  /** 可选的背景头图地址；仅用于签名，实际柔焦舞台由 StreamerHeader 渲染。 */
  backdropUrl?: string | null
}

/** 顶部身份区：名字、UID、房间号、收录区间与累计数字。三个页面共用，h1 是主播名。 */
export function ProfileHeader({ streamer }: ProfileHeaderProps) {
  const saved = useFavorites().includes(streamer.streamer_uid)
  const [saveError, setSaveError] = useState(false)
  const first = formatDayLabel(formatArchiveDay(streamer.first_live_start_ms))
  const last = formatDayLabel(formatArchiveDay(streamer.last_live_start_ms))

  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
      <div className="flex min-w-0 items-center gap-4 sm:gap-5">
        <StreamerAvatar
          src={streamer.avatar_url}
          size="md"
          className={cn(
            streamer.live
              ? "ring-2 ring-primary-fill/70"
              : "ring-1 ring-border",
          )}
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="break-all text-title-2 tracking-tight text-label sm:text-large-title">
              {streamer.streamer_name.trim() || `UID ${streamer.streamer_uid}`}
            </h1>
            {streamer.live ? (
              <span className="live-pulse-pill">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-white" />
                直播中
              </span>
            ) : null}
            <ChromeButton
              variant="glass"
              size="sm"
              aria-pressed={saved}
              title="收藏只保存在此浏览器"
              icon={<Star className={saved ? "fill-current text-tint" : undefined} />}
              onClick={() => setSaveError(!toggleFavorite(streamer.streamer_uid))}
            >
              {saved ? "已收藏" : "收藏"}
            </ChromeButton>
          </div>
          {saveError && (
            <p role="alert" className="mt-1 text-footnote text-danger">
              浏览器无法保存收藏，请检查本地存储权限。
            </p>
          )}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-footnote text-label-secondary">
            <Classification org={streamer.org} division={streamer.division} aria-hidden="true" />
            <span className="sr-only">{describeClassification(streamer.org, streamer.division)}</span>
            <span className="tabular-nums">UID {streamer.streamer_uid}</span>
            <Meta>
              <span className="tabular-nums">房间 {streamer.room_id}</span>
            </Meta>
            <Meta>
              <span>
                {first === last ? `收录于 ${first}` : `${first} 至 ${last}`}
              </span>
            </Meta>
          </p>
        </div>
      </div>

      <dl className="flex flex-wrap items-baseline gap-x-7 gap-y-3 sm:gap-x-9">
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.session_count)}
          </dd>
          <dt className="mt-0.5 text-caption text-label-secondary">场直播</dt>
        </div>
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.event_count)}
          </dd>
          <dt className="mt-0.5 text-caption text-label-secondary">条事件</dt>
        </div>
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.watched)}
          </dd>
          <dt className="mt-0.5 text-caption text-label-secondary">累计观看</dt>
        </div>
      </dl>
    </div>
  )
}

/**
 * 按页签导航后要把焦点放回新页面的同一个页签：键盘用户按方向键切过去之后，
 * 可以接着按方向键继续切，不用重新 Tab 回页签。
 */
let focusTabsAfterNavigation = false

function markTabFocusAfterNavigation() {
  focusTabsAfterNavigation = true
}

function consumeTabFocusAfterNavigation(): boolean {
  if (!focusTabsAfterNavigation) return false
  focusTabsAfterNavigation = false
  return true
}

/**
 * 「场次 / 歌单 / 日程」页签。每一页都是独立的地址，可以深链；
 * 切换就是导航，浏览器的前进后退照常可用。
 */
export function StreamerTabs({ uid, current }: { uid: string; current: StreamerTab }) {
  const navigate = useNavigate()
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!consumeTabFocusAfterNavigation()) return
    container.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
  }, [])

  function go(tab: StreamerTab) {
    if (tab === current) return
    // 只有在页签上操作才会走到这里，记下来给下一页
    markTabFocusAfterNavigation()
    void navigate({ to: TAB_ROUTES[tab], params: { uid }, search: {} })
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number | undefined
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % TABS.length; break
      case "ArrowLeft": next = (index - 1 + TABS.length) % TABS.length; break
      case "Home": next = 0; break
      case "End": next = TABS.length - 1; break
      default: return
    }
    event.preventDefault()
    go(TABS[next].value)
  }

  return (
    <div ref={container} role="tablist" aria-label="主播页面" className="studio-tabs">
      {TABS.map((tab, index) => {
        const selected = tab.value === current
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => go(tab.value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className="studio-tabs__item"
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

export interface StreamerHeaderProps {
  streamer: StreamerProfile
  tab: StreamerTab
  /** 通栏柔焦背景图地址，默认使用主播头像。 */
  backdropUrl?: string | null
}

/** 通栏柔焦沉浸式身份区 + 底缘下划线页签。下面接各页面自己的内容。 */
export function StreamerHeader({ streamer, tab, backdropUrl }: StreamerHeaderProps) {
  const bg = backdropUrl ?? streamer.avatar_url
  const [failedUrl, setFailedUrl] = useState<string | null>(null)

  return (
    <div className="immersive-stage">
      {bg && failedUrl !== bg ? (
        <div className="immersive-stage__backdrop">
          <img
            src={bg}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            decoding="async"
            onError={() => setFailedUrl(bg)}
          />
        </div>
      ) : null}
      <div className="immersive-stage__veil" aria-hidden="true" />
      <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-5 px-4 pt-6 sm:gap-6 sm:px-6 sm:pt-8">
        <ProfileHeader streamer={streamer} backdropUrl={bg} />
        <StreamerTabs uid={streamer.streamer_uid} current={tab} />
      </div>
    </div>
  )
}

/**
 * 主播资料取不到时的整页状态。404 不是「服务坏了」：这位主播没有被收录，重试也不会变，给回名录的出口；
 * 其余错误按原因说明并给重试。这一页只有它，标题是 h1。
 */
export function StreamerUnavailable({ uid, error, onRetry }: { uid: string; error: ApiError; onRetry: () => void }) {
  const missing = error.kind === "missing"
  const copy = describeStreamerError(error)
  return (
    <StateView
      state={missing ? "empty" : "error"}
      headingLevel={1}
      title={missing ? "找不到这位主播" : copy.title}
      description={
        missing
          ? `归档里没有 UID 为 ${uid} 的主播。可能链接写错了，也可能他还没有被收录。`
          : copy.description
      }
      action={
        missing ? (
          <ChromeLink href="/streamers">回到主播名录</ChromeLink>
        ) : (
          <ChromeButton variant="filled" icon={<RotateCcw />} onClick={onRetry}>
            重试
          </ChromeButton>
        )
      }
    />
  )
}

/** 主播页三个路由共用的顶栏：返回主播名录 + 站内导航 + 节点状态。 */
export function StreamerTopBar({ nav }: { nav: ReactNode }) {
  return (
    <TopBar
      nav={nav}
      status
      leading={
        <ChromeLink href="/streamers" variant="bare" icon={<ChevronLeft />} aria-label="返回主播名录">
          主播
        </ChromeLink>
      }
    />
  )
}

/** 路径里不是合法的 UID：不用去问服务端，直接按找不到处理。 */
export function InvalidStreamerUid({ nav }: { nav: ReactNode }) {
  return (
    <>
      <TopBar nav={nav} />
      <PageContainer>
        <StateView
          state="empty"
          headingLevel={1}
          title="找不到这位主播"
          description="链接里的 UID 不像一个有效的 B 站 UID。"
          action={<ChromeLink href="/streamers">回到主播名录</ChromeLink>}
        />
      </PageContainer>
    </>
  )
}
