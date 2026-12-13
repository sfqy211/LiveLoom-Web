import {
  DatePicker,
  ChromeButton,
  PageContainer,
  PageHeader,
  SearchField,
  StateView,
  TopBar,
} from "@/components/glass"
import { Loader2, RotateCcw, X } from "lucide-react"
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useSessionList, type DirectorySearch } from "@/lib/api"
import { SessionList } from "./SessionList"
import { describeEmpty, describeListError, hasFilters, normalizeKeyword } from "./presenters"

/** 输入停顿多久才把关键词写进 URL。再短的话，地址栏和请求会跟着每一次击键跳。 */
const KEYWORD_DEBOUNCE_MS = 300

/**
 * 搜索框和 URL 之间的同步账：上一次看到的 URL 值，以及本页刚写出去、还在等 URL 回显的值。
 * 「在等回显」要单独记一个标记：URL 被清空后值是 undefined，如果只拿值去比，
 * 它会和「没在等回显」撞在一起，把外部的改动误认成自己的回显。
 */
interface KeywordSync {
  seen: string | undefined
  awaiting: boolean
  echo: string | undefined
}

export interface DirectoryPageProps {
  /** URL 上当前的筛选条件，已经过校验。 */
  filters: DirectorySearch
  /** 防抖之后把关键词写进 URL；undefined 表示去掉这个条件。 */
  onKeywordCommit: (keyword: string | undefined) => void
  onDateChange: (day: string | undefined) => void
  /** 去掉全部筛选条件。 */
  onClear: () => void
}

/** 只在换了筛选条件、列表里还是上一份数据时出现：告诉访客旧列表正在被替换。 */
function RefreshingLabel() {
  return (
    <span
      role="status"
      aria-label="正在更新"
      className="inline-flex items-center gap-2 text-footnote text-label-secondary"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      正在更新
    </span>
  )
}

export function DirectoryPage({
  filters,
  onKeywordCommit,
  onDateChange,
  onClear,
}: DirectoryPageProps) {
  const filtered = hasFilters(filters)
  const list = useSessionList(filters)
  const searching = list.isPlaceholderData && list.isFetching

  // ---- 搜索框：本地受控，每一击键立刻回显；停顿之后才写 URL ----
  const [keyword, setKeyword] = useState(filters.streamer ?? "")
  const [sync, setSync] = useState<KeywordSync>({
    seen: filters.streamer,
    awaiting: false,
    echo: undefined,
  })

  if (filters.streamer !== sync.seen) {
    // 是自己刚写进去的那次回显就不动输入框——那一刻用户可能已经继续往下打了；
    // 后退、前进和「清除」改的 URL 才以 URL 为准
    const isEcho = sync.awaiting && filters.streamer === sync.echo
    setSync({ seen: filters.streamer, awaiting: false, echo: undefined })
    if (!isEcho) setKeyword(filters.streamer ?? "")
  }

  const timer = useRef<number | undefined>(undefined)
  const commit = useCallback(
    (value: string | undefined) => {
      if (value === filters.streamer) return
      setSync((prev) => ({ ...prev, awaiting: true, echo: value }))
      onKeywordCommit(value)
    },
    [filters.streamer, onKeywordCommit],
  )

  const nextKeyword = normalizeKeyword(keyword)
  useEffect(() => {
    if (nextKeyword === filters.streamer) return
    timer.current = window.setTimeout(() => commit(nextKeyword), KEYWORD_DEBOUNCE_MS)
    return () => window.clearTimeout(timer.current)
  }, [nextKeyword, filters.streamer, commit])

  const commitNow = (value: string) => {
    window.clearTimeout(timer.current)
    commit(normalizeKeyword(value))
  }

  const handleClear = () => {
    // 连同还没触发的防抖一起取消：否则清除之后 300ms，待提交的关键词会把筛选条件又写回来
    window.clearTimeout(timer.current)
    setKeyword("")
    setSync((prev) => ({ ...prev, awaiting: false, echo: undefined }))
    onClear()
  }

  let content: ReactNode
  if (list.isPending) {
    content = <StateView state="loading" rows={6} />
  } else if (list.isError) {
    const { title, description } = describeListError(list.error)
    content = (
      <StateView
        state="error"
        title={title}
        description={description}
        action={
          <>
            <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void list.refetch()}>
              重试
            </ChromeButton>
            {list.error.kind === "invalid" && filtered ? (
              <ChromeButton onClick={handleClear}>清除筛选</ChromeButton>
            ) : null}
          </>
        }
      />
    )
  } else {
    const sessions = list.data ?? []
    if (sessions.length === 0) {
      content = (
        <StateView
          state="empty"
          title={filtered ? "没有找到匹配的场次" : "还没有归档的直播"}
          description={describeEmpty(filters)}
          action={
            filtered ? (
              <ChromeButton variant="filled" onClick={handleClear}>
                清除筛选
              </ChromeButton>
            ) : undefined
          }
        />
      )
    } else {
      content = <SessionList sessions={sessions} busy={searching} />
    }
  }

  return (
    <>
      <TopBar
        controls={
          <>
            <SearchField
              value={keyword}
              onChange={setKeyword}
              onSubmit={commitNow}
              aria-label="搜索主播"
              placeholder="搜索主播"
              className="min-w-0 flex-1 sm:w-64 sm:flex-none"
            />
            <DatePicker value={filters.date} onChange={onDateChange} />
            {/* 窄屏只留图标（有可访问名称，视觉上不成挤不下的文字）；桌面带「清除」两字 */}
            <ChromeButton
              icon={<X />}
              onClick={handleClear}
              disabled={!filtered}
              aria-label="清除全部筛选条件"
            >
              <span className="hidden sm:inline">清除</span>
            </ChromeButton>
          </>
        }
      />
      <PageContainer>
        <PageHeader
          title="归档"
          description="按主播或开播日期找到那一场直播，再回看当时的弹幕。"
          actions={searching ? <RefreshingLabel /> : undefined}
        />
        {content}
      </PageContainer>
    </>
  )
}
