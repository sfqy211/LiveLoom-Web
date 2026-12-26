import {
  ChromeButton,
  ChromeLink,
  PageContainer,
  SegmentedControl,
  StateView,
  TopBar,
} from "@/components/glass"
import { ApiError, type StreamerProfile } from "@/lib/api"
import { formatCount, formatDayLabel } from "@/lib/format"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { ChevronLeft, Radio, RotateCcw } from "lucide-react"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Star } from "lucide-react"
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

/** 顶部身份区：名字、UID、房间号、收录区间与累计数字。三个页面共用，h1 是主播名。 */
export function ProfileHeader({ streamer }: { streamer: StreamerProfile }) {
  const saved = useFavorites().includes(streamer.streamer_uid)
  const [saveError, setSaveError] = useState(false)
  const first = formatDayLabel(formatArchiveDay(streamer.first_live_start_ms))
  const last = formatDayLabel(formatArchiveDay(streamer.last_live_start_ms))

  return (
    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 items-start gap-4">
        <StreamerAvatar src={streamer.avatar_url} size="md" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="break-all text-title-2 text-label sm:text-large-title">
              {streamer.streamer_name.trim() || `UID ${streamer.streamer_uid}`}
            </h1>
            <ChromeButton variant="glass" size="sm" aria-pressed={saved} title="收藏只保存在此浏览器"
              icon={<Star className={saved ? "fill-current text-tint" : undefined} />}
              onClick={() => setSaveError(!toggleFavorite(streamer.streamer_uid))}>
              {saved ? "已收藏" : "收藏"}
            </ChromeButton>
          </div>
          {saveError && <p role="alert" className="text-footnote text-danger">浏览器无法保存收藏，请检查本地存储权限。</p>}
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-footnote text-label-secondary">
            <Classification org={streamer.org} division={streamer.division} aria-hidden="true" />
            <span className="sr-only">{describeClassification(streamer.org, streamer.division)}</span>
            <span className="tabular-nums">UID {streamer.streamer_uid}</span>
            <Meta>
              <span className="tabular-nums">房间 {streamer.room_id}</span>
            </Meta>
            {streamer.live ? (
              <Meta>
                <span className="flex items-center gap-1.5 text-success">
                  <Radio className="size-3.5" aria-hidden="true" />
                  正在直播
                </span>
              </Meta>
            ) : null}
            <Meta>
              <span>
                {first === last ? `收录于 ${first}` : `${first} 至 ${last}`}
              </span>
            </Meta>
          </p>
        </div>
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.session_count)}
          </dd>
          <dt className="mt-0.5 text-footnote text-label-secondary">场直播</dt>
        </div>
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.event_count)}
          </dd>
          <dt className="mt-0.5 text-footnote text-label-secondary">条事件</dt>
        </div>
        <div>
          <dd className="text-title-3 font-semibold tabular-nums text-label">
            {formatCount(streamer.watched)}
          </dd>
          <dt className="mt-0.5 text-footnote text-label-secondary">累计观看</dt>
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

/**
 * 「场次 / 歌单 / 日程」页签。每一页都是独立的地址，可以深链；
 * 切换就是导航，浏览器的前进后退照常可用。
 */
export function StreamerTabs({ uid, current }: { uid: string; current: StreamerTab }) {
  const navigate = useNavigate()
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focusTabsAfterNavigation) return
    focusTabsAfterNavigation = false
    container.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus()
  }, [])
  return (
    <div ref={container} className="w-full sm:w-auto">
      <SegmentedControl<StreamerTab>
        aria-label="主播页面"
        options={TABS}
        value={current}
        onChange={(tab) => {
          // 只有在页签上操作才会走到这里，记下来给下一页
          focusTabsAfterNavigation = true
          void navigate({ to: TAB_ROUTES[tab], params: { uid }, search: {} })
        }}
      />
    </div>
  )
}

/** 身份区 + 页签。下面接各页面自己的内容。 */
export function StreamerHeader({ streamer, tab }: { streamer: StreamerProfile; tab: StreamerTab }) {
  return (
    <div className="flex flex-col gap-3">
      <ProfileHeader streamer={streamer} />
      <StreamerTabs uid={streamer.streamer_uid} current={tab} />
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
