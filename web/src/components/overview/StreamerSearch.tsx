import { GlassLayer, SearchField } from "@/components/glass"
import { useStreamerList, type StreamerSummary } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { cn } from "@/lib/utils"
import { LayoutGroup, motion, useReducedMotion } from "motion/react"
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

/** 唤起动效：时长与缓动和设计系统里的 `--ease-sheet` 同一手感。 */
const OVERLAY_DURATION = 0.3
const PANEL_EASE = [0.32, 0.72, 0, 1] as const
/** 共享布局动画的 id：页面上的搜索栏与浮层里的搜索框是同一个「元素」，位移由它串起来。 */
const SEARCH_LAYOUT_ID = "streamer-search-box"

export interface StreamerSearchProps {
  /** 管理面板搜索包含已撤回场次的主播。 */
  admin?: boolean
  onOpenStreamer: (uid: string) => void
}

/**
 * 主播搜索入口：平时是页面上的一个搜索栏外观的按钮，点一下唤起浮层。
 *
 * 唤起时：背景模糊压暗，搜索框本体从页面上的原位滑到屏幕中间偏上，输入框自动获得焦点；
 * 关闭时再滑回原位。起止是同一个元素（共享 layoutId），所以位移有始有终。
 * 然后边打边搜：
 * - 每 250ms 防抖后拿当前的词查一次名录（后端按名字子串 / 精确 UID / 精确房间号匹配）；
 * - 选中后交给调用方打开主播详情或管理该主播的场次；
 * - 键盘：上下移动、Esc 关闭浮层、回车进当前高亮的那位（没有高亮就进第一位）；
 * - 点背景、按 Esc 关闭浮层，焦点回到页面上的搜索栏。
 *
 * 没有「搜索」按钮：搜索即输入，进人即跳转。
 */
export function StreamerSearch({ onOpenStreamer, admin }: StreamerSearchProps): ReactElement {
  const listboxId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const reducedMotion = useReducedMotion()
  const [open, setOpen] = useState(false)
  const [keyword, setKeyword] = useState("")
  const [debounced, setDebounced] = useState<string | undefined>(undefined)
  const [active, setActive] = useState(-1)

  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    timer.current = window.setTimeout(() => setDebounced(normalizeQuery(keyword)), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer.current)
  }, [keyword])

  // 浮层没打开、或者还没输入时不查名录：避免每次开合都打一次全量列表。
  const list = useStreamerList({ q: debounced, admin }, { enabled: open && debounced !== undefined })
  // 空输入不展开：清空之后不应残留下一次的结果。
  // 防抖有 250ms，清空后这一小段里 `debounced` 还是旧词，所以用「搜索词是否为空」+ `isFetching`
  // 一起判断：词空了就立刻收，不必等防抖到点。
  const hasQuery = keyword.trim().length > 0
  const visible = open && hasQuery && debounced !== undefined
  // 词变了正在取新结果、或者旧结果还是上一次的词：都还没到「可展示」的状态
  const settled = debounced === normalizeQuery(keyword)
  const suggestions = settled && !list.isFetching && !list.isError
    ? (list.data ?? []).slice(0, MAX_SUGGESTIONS)
    : []

  const close = useCallback(() => {
    setOpen(false)
    setKeyword("")
    setDebounced(undefined)
    setActive(-1)
    // 浮层卸掉之后把焦点还给触发按钮，键盘用户不会丢焦点
    window.requestAnimationFrame(() => triggerRef.current?.focus())
  }, [])

  // 浮层打开时锁住页面滚动；关闭或卸载时恢复
  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.body.style.overflow = previous
    }
  }, [open])

  // Esc 关闭浮层：输入框里有候选时 SearchField 会把 Esc 交给 onNavigate，
  // 没有候选时走这里兜底。
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        close()
      }
    }
    document.addEventListener("keydown", onKeyDown)
    return () => document.removeEventListener("keydown", onKeyDown)
  }, [open, close])

  const openStreamer = useCallback(
    (streamer: StreamerSummary) => {
      close()
      onOpenStreamer(streamer.streamer_uid)
    },
    [close, onOpenStreamer],
  )

  const navigate = (key: "ArrowDown" | "ArrowUp" | "Escape" | "Enter"): boolean => {
    if (key === "Escape") {
      close()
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
    // 回车：进高亮的那位；没高亮就进第一位。总比什么都不发生好。
    openStreamer(suggestions[active] ?? suggestions[0])
    return true
  }

  const handleChange = (value: string) => {
    setKeyword(value)
    // 词一变就把高亮复位：否则回车会进到上一个词里的第 N 位
    setActive(-1)
  }

  /**
   * 把 Tab 焦点圈在面板里（输入框与清除按钮）。
   * 面板里可聚焦的元素很少，不值得为它引入一套完整的焦点陷阱。
   */
  const trapTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return
    const panel = panelRef.current
    if (!panel) return
    const focusables = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'input, button, [href], [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((element) => !element.hasAttribute("disabled"))
    if (focusables.length === 0) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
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
    <LayoutGroup>
      {/* 页面上的静态搜索栏：长得像输入框，点开后在浮层里编辑。
          打开时留一个同尺寸的占位，页面不会因为按钮消失而跳动。 */}
      {open ? (
        <div
          aria-hidden="true"
          data-size="lg"
          className="chrome-input chrome-search-trigger invisible mx-auto w-full max-w-2xl"
        >
          <span className="chrome-input__icon">
            <SearchIcon aria-hidden="true" />
          </span>
          <span className="chrome-search-trigger__placeholder">{SEARCH_PLACEHOLDER}</span>
        </div>
      ) : (
        <motion.button
          ref={triggerRef}
          layoutId={SEARCH_LAYOUT_ID}
          transition={{
            duration: reducedMotion ? 0.01 : OVERLAY_DURATION,
            ease: PANEL_EASE,
          }}
          type="button"
          aria-label={SEARCH_LABEL}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          data-size="lg"
          className="chrome-input chrome-search-trigger mx-auto w-full max-w-2xl"
        >
          <GlassLayer />
          <span className="chrome-input__icon">
            <SearchIcon aria-hidden="true" />
          </span>
          <span className="chrome-search-trigger__placeholder">{SEARCH_PLACEHOLDER}</span>
        </motion.button>
      )}

      {/* 背景层常驻、只切透明度：淡出比卸载更容易控制；面板本身没有内容时不可交互 */}
      <div
        className="search-overlay"
        data-open={open ? "true" : "false"}
        aria-hidden={open ? undefined : true}
        role="presentation"
        onClick={close}
      >
        <div className="search-overlay__stage">
          {open ? (
            <div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label={SEARCH_LABEL}
              className="search-overlay__panel"
              // 点面板内部不触发背景的关闭
              onClick={(event) => event.stopPropagation()}
              onKeyDown={trapTab}
            >
              {/* 只有搜索框本身参与共享布局动画（从页面原位滑到这里）。
                  候选项必须放在它外面：如果包在同一个 layoutId 里，展开候选会改变
                  元素高度，Framer Motion 会把输入框和列表一起压缩再展开。 */}
              <motion.div
                layoutId={SEARCH_LAYOUT_ID}
                transition={{
                  duration: reducedMotion ? 0.01 : OVERLAY_DURATION,
                  ease: PANEL_EASE,
                }}
                className="rounded-full shadow-popover"
              >
                <SearchField
                  value={keyword}
                  onChange={handleChange}
                  autoFocus
                  size="lg"
                  aria-label={SEARCH_LABEL}
                  placeholder={SEARCH_PLACEHOLDER}
                  combobox={{ activeIndex: active, listboxId, onNavigate: navigate }}
                />
              </motion.div>
              {body ? (
                <motion.div
                  initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: reducedMotion ? 0.01 : 0.18, ease: PANEL_EASE }}
                  className="chrome-surface absolute inset-x-0 top-[calc(100%+8px)] rounded-2xl"
                >
                  <GlassLayer frosted />
                  <div className="max-h-[55dvh] overflow-y-auto rounded-2xl py-1.5">{body}</div>
                </motion.div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </LayoutGroup>
  )
}
