import { ChromeButton, PageContainer, PageHeader, StateView, TopBar } from "@/components/glass"
import { Loader2, RotateCcw } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useStreamerList, type StreamersSearch } from "@/lib/api"
import { useFavorites } from "@/lib/favorites"
import { StreamerCatalog } from "./StreamerCatalog"
import { describeStreamerEmpty, describeStreamerError } from "./presenters"

export interface StreamersPageProps {
  /** URL 上当前的筛选条件，已经过校验。 */
  filters: StreamersSearch
  /** 打开某一位主播的详情页。 */
  onOpenStreamer: (uid: string) => void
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
  onOpenStreamer,
  nav,
}: StreamersPageProps) {
  const list = useStreamerList({
    q: filters.q,
    org: filters.org,
    division: filters.division,
    scope: filters.scope,
  })
  // 不新建数组：effect 的依赖里有它，每次渲染都是新引用会让自动锁定反复触发
  const streamers = useMemo(() => list.data ?? [], [list.data])
  const favorites = useFavorites()
  const [savedOnly, setSavedOnly] = useState(false)
  const visible = savedOnly ? streamers.filter((s) => favorites.includes(s.streamer_uid)) : streamers
  const busy = list.isPlaceholderData && list.isFetching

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
          <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void list.refetch()}>
            重试
          </ChromeButton>
        }
      />
    )
  } else if (savedOnly && visible.length === 0) {
    content = <StateView state="empty" title="当前列表里没有收藏的主播"
      description="在主播详情页点收藏，记录会保存在当前浏览器中。" />
  } else if (streamers.length === 0) {
    content = (
      <StateView
        state="empty"
        title={filters.q ? "没有找到这位主播" : "还没有收录主播"}
        description={describeStreamerEmpty(filters.q)}
        action={undefined}
      />
    )
  } else {
    content = (
      <>
        <StreamerCatalog streamers={visible} busy={busy} />
      </>
    )
  }

  return (
    <>
      {/* 名录页不放搜索框：搜索是首页的职责，这里只需要浏览与筛选 */}
      <TopBar nav={nav} status />
      <PageContainer>
        <PageHeader
          title="主播名录"
          description="按所属社团与分区查看每位主播录过多少场。点开一位，看他的活跃度和全部场次。"
          actions={
            <div className="flex items-center gap-2">
              {busy && <RefreshingLabel />}
              <ChromeButton aria-pressed={savedOnly} variant={savedOnly ? "filled" : "plain"}
                onClick={() => setSavedOnly(!savedOnly)}>
                {savedOnly ? "查看全部" : "只看收藏"}
              </ChromeButton>
            </div>
          }
        />
        <div className="flex flex-col gap-4">{content}</div>
      </PageContainer>

    </>
  )
}
