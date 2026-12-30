import { GlassLayer, SearchField } from "@/components/glass"
import { useStreamerList, type StreamerSummary } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Loader2, Search as SearchIcon } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react"
import { Classification } from "@/components/streamers/Classification"
import { normalizeQuery } from "@/components/streamers/presenters"
import { StreamerAvatar } from "@/components/streamers/StreamerAvatar"

/** 输入停顿多久才发请求。再短会在每一击键上打一次数据库。 */
const SEARCH_DEBOUNCE_MS = 250
/** 候选最多列几条：再多下拉框就盖住整屏了。 */
const MAX_SUGGESTIONS = 6

/** 首页和管理面板共用搜索提示与可访问名称。 */
const SEARCH_PLACEHOLDER = "搜索主播名、UID 或直播间号"
const SEARCH_LABEL = "搜索主播"

export interface StreamerSearchProps {
  /** 管理面板搜索包含已撤回场次的主播。 */
  admin?: boolean
  onOpenStreamer: (uid: string) => void
  /** 输入框尺寸，顶栏用 `sm`，管理面板默认 `md`。 */
  size?: "sm" | "md" | "lg"
  className?: string
}

/**
 * 主播搜索入口：原地输入 + 贴合下拉候选，没有全屏聚焦遮罩或位移动效。
 * - 每 250ms 防抖后拿当前的词查一次名录（后端按名字子串 / 精确 UID / 精确房间号匹配）；
 * - 选中后交给调用方打开主播详情或管理该主播的场次；
 * - 键盘：上下移动、Esc 收起候选、回车进当前高亮的那位（没有高亮就进第一位）；
 * - 点组件外部收起候选。
 */
export function StreamerSearch({
  onOpenStreamer,
  admin,
  size = "md",
  className,
}: StreamerSearchProps): ReactElement {
  const listboxId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const [focused, setFocused] = useState(false)
  const [keyword, setKeyword] = useState("")
  const [debounced, setDebounced] = useState<string | undefined>(undefined)
  const [active, setActive] = useState(-1)

  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    timer.current = window.setTimeout(() => setDebounced(normalizeQuery(keyword)), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer.current)
  }, [keyword])

  // 输入框没聚焦或还没输入时不查名录，避免首屏多发一次全量列表请求。
  const list = useStreamerList({ q: debounced, admin }, { enabled: focused && debounced !== undefined })
  // 空输入不展开：清空之后不应残留下一次的结果。
  const hasQuery = keyword.trim().length > 0
  const visible = focused && hasQuery && debounced !== undefined
  const settled = debounced === normalizeQuery(keyword)
  const suggestions = settled && !list.isFetching && !list.isError
    ? (list.data ?? []).slice(0, MAX_SUGGESTIONS)
    : []

  // 点击外部收起候选列表
  useEffect(() => {
    if (!focused) return
    const onMouseDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setFocused(false)
        setActive(-1)
      }
    }
    document.addEventListener("mousedown", onMouseDown)
    return () => document.removeEventListener("mousedown", onMouseDown)
  }, [focused])

  const openStreamer = useCallback(
    (streamer: StreamerSummary) => {
      setKeyword("")
      setDebounced(undefined)
      setFocused(false)
      setActive(-1)
      onOpenStreamer(streamer.streamer_uid)
    },
    [onOpenStreamer],
  )

  const navigate = (key: "ArrowDown" | "ArrowUp" | "Escape" | "Enter"): boolean => {
    if (key === "Escape") {
      setFocused(false)
      setActive(-1)
      return true
    }
    if (!visible || suggestions.length === 0) return false
    if (key === "ArrowDown") {
      setActive((prev) => (prev + 1) % suggestions.length)
      return true
    }
    if (key === "ArrowUp") {
      setActive((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1))
      return true
    }
    // 回车：进高亮的那位；没高亮就进第一位。
    openStreamer(suggestions[active] ?? suggestions[0])
    return true
  }

  const handleChange = (value: string) => {
    setKeyword(value)
    setActive(-1)
    if (!focused) setFocused(true)
  }

  let body: ReactElement | null
  if (!visible) {
    body = null
  } else if (!settled || list.isPending || list.isFetching) {
    body = (
      <p
        className="flex items-center gap-2 px-4 py-3 text-subhead text-label-secondary"
        role="status"
        aria-label="正在搜索"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
        正在搜索…
      </p>
    )
  } else if (list.isError) {
    body = (
      <p role="alert" className="px-4 py-3 text-subhead text-danger">
        主播搜索失败，请稍后重试。
      </p>
    )
  } else if (suggestions.length === 0) {
    body = (
      <p className="flex items-start gap-2 px-4 py-3 text-subhead text-label-secondary">
        <SearchIcon className="mt-0.5 size-4 shrink-0 text-label-tertiary" aria-hidden="true" />
        <span>没有找到名字、UID 或直播间号匹配「{debounced}」的主播。</span>
      </p>
    )
  } else {
    body = (
      <ul role="listbox" id={listboxId} aria-label="匹配的主播" className="flex flex-col">
        {suggestions.map((streamer, index) => (
          <li
            key={streamer.streamer_uid}
            id={`${listboxId}-option-${index}`}
            role="option"
            aria-selected={index === active}
            // 用 mousedown 而不是 click：click 之前 input 会先失焦，下拉一旦收起就点不中了
            onMouseDown={(event) => {
              event.preventDefault()
              openStreamer(streamer)
            }}
            onMouseEnter={() => setActive(index)}
            className={cn(
              "flex cursor-pointer items-center gap-3 px-3 py-2.5",
              index === active ? "bg-row-hover" : "bg-transparent",
            )}
          >
            <StreamerAvatar src={streamer.avatar_url} />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="truncate text-subhead font-semibold text-label">
                  {streamer.streamer_name.trim() || `UID ${streamer.streamer_uid}`}
                </span>
                {streamer.live ? (
                  <span className="text-caption text-success">正在直播</span>
                ) : null}
              </span>
              <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-caption text-label-tertiary">
                <span className="tabular-nums">UID {streamer.streamer_uid}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">房间 {streamer.room_id}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatCount(streamer.session_count)} 场</span>
              </span>
            </span>
            <Classification
              org={streamer.org}
              division={streamer.division}
              aria-hidden="true"
              className="hidden shrink-0 sm:inline-flex"
            />
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div ref={containerRef} className={cn("relative w-full", className)}>
      <SearchField
        value={keyword}
        onChange={handleChange}
        onFocus={() => setFocused(true)}
        size={size}
        aria-label={SEARCH_LABEL}
        placeholder={SEARCH_PLACEHOLDER}
        combobox={{ activeIndex: active, listboxId, onNavigate: navigate }}
      />
      {body ? (
        <div className="chrome-surface absolute inset-x-0 top-[calc(100%+8px)] z-50 rounded-2xl shadow-popover">
          <GlassLayer frosted />
          <div className="max-h-[55dvh] overflow-y-auto rounded-2xl py-1.5">{body}</div>
        </div>
      ) : null}
    </div>
  )
}
