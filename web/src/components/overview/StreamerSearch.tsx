import { SearchField } from "@/components/glass"
import { useStreamerList, type StreamerSummary } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Loader2, Search as SearchIcon, UserRound } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react"
import { Classification } from "@/components/streamers/Classification"
import { normalizeQuery } from "@/components/streamers/presenters"

/** 输入停顿多久才发请求。再短会在每一击键上打一次数据库。 */
const SEARCH_DEBOUNCE_MS = 250
/** 候选最多列几条：再多下拉框就盖住整屏了。 */
const MAX_SUGGESTIONS = 6

/** 搜索框的提示语与可访问名称。写死在这里，因为只有这一个搜索框用。 */
const SEARCH_PLACEHOLDER = "搜索主播名、UID 或直播间号"
const SEARCH_LABEL = "搜索主播"

export interface StreamerSearchProps {
  /** 选中某位主播：跳去他的详情页。 */
  onOpenStreamer: (uid: string) => void
}

/**
 * 首页的搜索框：边打边搜，直接在下面列出匹配的主播。
 *
 * 行为：
 * - 每 250ms 防抖后拿当前的词查一次名录（后端按名字子串 / 精确 UID / 精确房间号匹配）；
 * - 候选里点一下就进那位主播的详情页；
 * - 键盘：上下移动、Esc 收起、回车进当前高亮的那位（没有高亮就进第一位）；
 * - 没有输入时不发请求，只显示一条提示。
 *
 * 没有「搜索」按钮：搜索即输入，进人即跳转。
 */
export function StreamerSearch({ onOpenStreamer }: StreamerSearchProps): ReactElement {
  const listboxId = useId()
  const [keyword, setKeyword] = useState("")
  const [debounced, setDebounced] = useState<string | undefined>(undefined)
  const [active, setActive] = useState(-1)
  const [open, setOpen] = useState(false)

  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    timer.current = window.setTimeout(() => setDebounced(normalizeQuery(keyword)), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer.current)
  }, [keyword])

  const list = useStreamerList({ q: debounced })
  const suggestions = (list.data ?? []).slice(0, MAX_SUGGESTIONS)
  // 空输入不展开：清空之后不应残留下一次的结果
  const visible = open && debounced !== undefined && keyword.trim().length > 0 && !list.isError

  const openStreamer = useCallback(
    (streamer: StreamerSummary) => {
      setOpen(false)
      onOpenStreamer(streamer.streamer_uid)
    },
    [onOpenStreamer],
  )

  const navigate = (key: "ArrowDown" | "ArrowUp" | "Escape" | "Enter"): boolean => {
    if (!visible || suggestions.length === 0) return false
    if (key === "Escape") {
      setOpen(false)
      return true
    }
    if (key === "ArrowDown") {
      setActive((prev) => (prev + 1) % suggestions.length)
      return true
    }
    if (key === "ArrowUp") {
      setActive((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1))
      return true
    }
    // 回车：进高亮的那位；没高亮就进第一位。总比什么都不发生好。
    openStreamer(suggestions[Math.max(active, 0)])
    return true
  }

  const handleChange = (value: string) => {
    setKeyword(value)
    // 词一变就把高亮复位：否则回车会进到上一个词里的第 N 位
    setActive(-1)
    setOpen(true)
  }

  let body: ReactElement | null
  if (!visible) {
    body = null
  } else if (list.isPending || list.isFetching) {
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
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-fill text-label-secondary">
              <UserRound className="size-4" aria-hidden="true" />
            </span>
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
    <div className="relative mx-auto w-full max-w-2xl text-left">
      <SearchField
        value={keyword}
        onChange={handleChange}
        onFocus={() => setOpen(true)}
        // 失焦收下拉，但要给点击留一点时间（mousedown 已经处理了，这里只是收尾）
        onBlur={() => setOpen(false)}
        size="lg"
        aria-label={SEARCH_LABEL}
        placeholder={SEARCH_PLACEHOLDER}
        combobox={{ activeIndex: active, listboxId, onNavigate: navigate }}
      />
      {body ? (
        <div className="chrome-surface chrome-surface--bar absolute inset-x-0 top-[calc(100%+8px)] z-30 overflow-hidden rounded-3xl py-1.5">
          {body}
        </div>
      ) : null}
    </div>
  )
}
