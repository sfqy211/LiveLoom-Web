import {
  ChromeButton,
  PageContainer,
  PageHeader,
  SearchField,
  StateView,
  TopBar,
} from "@/components/glass"
import { Loader2, RotateCcw } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useStreamerList, useStreamerTaxonomy, type StreamersSearch } from "@/lib/api"
import { OrgFilter, type OrgFilterValue } from "./OrgFilter"
import { StreamerList, StreamerSummaryLine } from "./StreamerList"
import {
  describeMatchedQuery,
  describeStreamerEmpty,
  describeStreamerError,
  isAtStreamerLimit,
  normalizeQuery,
} from "./presenters"

/** 输入停顿多久才把关键词写进 URL。和目录页同一档。 */
const QUERY_DEBOUNCE_MS = 300

export interface StreamersPageProps {
  /** URL 上当前的搜索词与锁定的主播，已经过校验。 */
  filters: StreamersSearch
  /** 把搜索词写进 URL；undefined 表示去掉。 */
  onQueryCommit: (query: string | undefined) => void
  /** 打开某一位主播的详情页。 */
  onOpenStreamer: (uid: string) => void
  /** 写回归属筛选（社团 / 分区 / 未分类）。 */
  onFilterChange: (next: OrgFilterValue) => void
  /** 站内导航。 */
  nav: ReactNode
}

/** 只在换了条件、列表里还是上一份数据时出现。 */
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

/**
 * 主播名录。这一页的两种看法：
 * - 不锁定时：全部主播的清单，可以搜（名字 / UID / 直播间号），可以点开某一位；
 * - 锁定某一位时：他的最近场次，上方是身份信息和累计数据。
 *
 * 从首页搜索跳过来时带着 ?q=，这里负责把唯一匹配的那一位锁上——
 * 「跳到名录并直接锁定到他」就是这一跳。
 */
export function StreamersPage({
  filters,
  onQueryCommit,
  onOpenStreamer,
  onFilterChange,
  nav,
}: StreamersPageProps) {
  const list = useStreamerList({
    q: filters.q,
    org: filters.org,
    division: filters.division,
    scope: filters.scope,
  })
  const taxonomy = useStreamerTaxonomy()
  // 不新建数组：effect 的依赖里有它，每次渲染都是新引用会让自动锁定反复触发
  const streamers = useMemo(() => list.data ?? [], [list.data])
  const busy = list.isPlaceholderData && list.isFetching

  // ---- 搜索框：本地受控，每一击键立刻回显；停顿之后才写 URL ----
  const [keyword, setKeyword] = useState(filters.q ?? "")
  const [seen, setSeen] = useState(filters.q)
  if (filters.q !== seen) {
    // URL 变了（后退、前进、首页跳进来）：以 URL 为准
    setSeen(filters.q)
    setKeyword(filters.q ?? "")
  }

  const timer = useRef<number | undefined>(undefined)
  const commit = useCallback(
    (value: string | undefined) => {
      if (value === filters.q) return
      // 换了搜索词就不再锁定旧的主播：锁定的是「当前搜索找到的那一位」
      onQueryCommit(value)
    },
    [filters.q, onQueryCommit],
  )

  const nextKeyword = normalizeQuery(keyword)
  useEffect(() => {
    if (nextKeyword === filters.q) return
    timer.current = window.setTimeout(() => commit(nextKeyword), QUERY_DEBOUNCE_MS)
    return () => window.clearTimeout(timer.current)
  }, [nextKeyword, filters.q, commit])

  const commitNow = (value: string) => {
    window.clearTimeout(timer.current)
    commit(normalizeQuery(value))
  }

  const clearSearch = () => {
    window.clearTimeout(timer.current)
    setKeyword("")
    onQueryCommit(undefined)
  }

  // ---- 搜索命中唯一一位时，直接进他的详情页 ----
  // 名录本身不承载单人视图：那一位的场次、活跃度都在 /streamers/{uid}。
  // 只自动跳一次：访客从详情页点「返回主播名录」回来时，不要再被弹回去。
  const settled = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!filters.q) return
    if (list.isPlaceholderData || !list.data) return
    if (streamers.length !== 1) return
    const only = streamers[0]
    const claim = `${filters.q}:${only.streamer_uid}`
    if (settled.current === claim) return
    settled.current = claim
    onOpenStreamer(only.streamer_uid)
  }, [filters.q, list.data, list.isPlaceholderData, streamers, onOpenStreamer])

  let content: ReactNode
  if (list.isPending) {
    content = <StateView state="loading" rows={8} />
  } else if (list.isError) {
    const { title, description } = describeStreamerError(list.error)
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
            {filters.q ? <ChromeButton onClick={clearSearch}>清空搜索</ChromeButton> : null}
          </>
        }
      />
    )
  } else if (streamers.length === 0) {
    content = (
      <StateView
        state="empty"
        title={filters.q ? "没有找到这位主播" : "还没有收录主播"}
        description={describeStreamerEmpty(filters.q)}
        action={filters.q ? <ChromeButton onClick={clearSearch}>清空搜索</ChromeButton> : undefined}
      />
    )
  } else {
    content = (
      <>
        {filters.q ? (
          <p className="text-footnote text-label-tertiary">
            {describeMatchedQuery(filters.q)}，找到 {streamers.length} 位
          </p>
        ) : null}
        <StreamerList streamers={streamers} busy={busy} />
        <StreamerSummaryLine count={streamers.length} limited={isAtStreamerLimit(streamers)} />
      </>
    )
  }

  return (
    <>
      <TopBar
        nav={nav}
        controls={
          <SearchField
            value={keyword}
            onChange={setKeyword}
            onSubmit={commitNow}
            aria-label="搜索主播"
            placeholder="主播名、UID 或直播间号"
            className="min-w-0 flex-1 sm:w-72 sm:flex-none"
          />
        }
      />
      <PageContainer>
        <PageHeader
          title="主播名录"
          description="按所属社团与分区查看每位主播录过多少场。点开一位，看他的活跃度和全部场次。"
          actions={busy ? <RefreshingLabel /> : undefined}
        />
        <div className="flex flex-col gap-4">
          <OrgFilter
            taxonomy={taxonomy.data}
            value={{ org: filters.org, division: filters.division, scope: filters.scope }}
            onChange={onFilterChange}
            onRetry={taxonomy.isError ? () => void taxonomy.refetch() : undefined}
          />
          {content}
        </div>
      </PageContainer>

    </>
  )
}
