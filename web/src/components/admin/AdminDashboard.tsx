import {
  ChromeButton,
  ChromeLink,
  MaterialCard,
  PageContainer,
  StateView,
  TopBar,
} from "@/components/glass"
import {
  useAdminSessionList,
  useRestoreSession,
  useWithdrawSession,
  useStreamerList,
  useStreamerTaxonomy,
  ADMIN_PAGE_SIZE,
  type AdminSessionSummary,
  type StreamerSummary,
} from "@/lib/api"
import { formatCount, formatDayLabel, formatTime } from "@/lib/format"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { cn } from "@/lib/utils"
import { ChevronLeft, ChevronRight, LogOut, RotateCcw, ShieldCheck, Undo2 } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Classification } from "@/components/streamers/Classification"
import { describeClassification } from "@/components/streamers/classification-copy"
import { ClassificationDialog } from "@/components/streamers/ClassificationDialog"
import { describeStreamerError } from "@/components/streamers/presenters"

type Tab = "streamers" | "sessions"

const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: "streamers", label: "主播归属" },
  { value: "sessions", label: "场次" },
]

export interface AdminDashboardProps {
  onLogout: () => void
}

/**
 * 管理面板。
 *
 * 两个页签，各自只做一件事：
 * - 主播归属：改每位主播的社团与分区；
 * - 场次：撤回 / 恢复。撤回是软删——列表里仍然看得见，带「已撤回」标记，
 *   点恢复就回到公开站。
 *
 * 公开站完全只读：这里的每个入口都要管理员会话。
 */
export function AdminDashboard({ onLogout }: AdminDashboardProps) {
  const [tab, setTab] = useState<Tab>("streamers")

  return (
    <>
      <TopBar
        nav={
          <nav aria-label="管理导航" className="flex items-center gap-0.5">
            {TABS.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={tab === item.value}
                onClick={() => setTab(item.value)}
                className={cn(
                  "chrome-button chrome-button--bare !h-9 !px-2 !text-footnote sm:!px-3",
                  tab === item.value
                    ? "!bg-row-active font-semibold !text-label"
                    : "!text-label-secondary",
                )}
              >
                {item.label}
              </button>
            ))}
          </nav>
        }
        controls={
          <div className="flex items-center gap-2">
            <ChromeLink href="/" variant="bare" className="!h-9 !px-2 !text-footnote">
              回到公开站
            </ChromeLink>
            <ChromeButton icon={<LogOut />} aria-label="退出登录" onClick={onLogout}>
              退出
            </ChromeButton>
          </div>
        }
      />
      <PageContainer>
        <div className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div>
            <p className="eyebrow mb-2 flex items-center gap-1.5">
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              管理员
            </p>
            <h1 className="text-title-2 text-label sm:text-large-title">管理面板</h1>
          </div>
        </div>
        {tab === "streamers" ? <StreamerAdmin /> : <SessionAdmin />}
      </PageContainer>
    </>
  )
}

/** 主播归属管理。复用公开名录的数据与筛选。 */
function StreamerAdmin() {
  const [query, setQuery] = useState("")
  const [editing, setEditing] = useState<StreamerSummary | null>(null)
  const list = useStreamerList({ q: query.trim() || undefined })
  const taxonomy = useStreamerTaxonomy()

  let content: ReactNode
  if (list.isPending) {
    content = <StateView state="loading" rows={6} />
  } else if (list.isError) {
    const copy = describeStreamerError(list.error)
    content = (
      <StateView
        state="error"
        title={copy.title}
        description={copy.description}
        action={
          <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void list.refetch()}>
            重试
          </ChromeButton>
        }
      />
    )
  } else if ((list.data ?? []).length === 0) {
    content = (
      <StateView
        state="empty"
        title="没有匹配的主播"
        description="换个关键词试试。主播只有在被收录过一次直播之后才会出现在这里。"
      />
    )
  } else {
    content = (
      <MaterialCard as="div" className="overflow-hidden p-0">
        <ul role="list" className="flex flex-col gap-0.5 p-2">
          {(list.data ?? []).map((streamer) => (
            <li
              key={streamer.streamer_uid}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-3 py-2.5 transition-colors hover:bg-row-hover sm:px-4"
            >
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="truncate text-body font-semibold text-label">
                    {streamer.streamer_name.trim() || `UID ${streamer.streamer_uid}`}
                  </span>
                  <span className="text-caption tabular-nums text-label-tertiary">
                    UID {streamer.streamer_uid} · 房间 {streamer.room_id}
                  </span>
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-2">
                  <Classification org={streamer.org} division={streamer.division} aria-hidden="true" />
                  <span className="sr-only">
                    {describeClassification(streamer.org, streamer.division)}
                  </span>
                </p>
              </div>
              <ChromeButton size="sm" variant="filled" onClick={() => setEditing(streamer)}>
                编辑归属
              </ChromeButton>
            </li>
          ))}
        </ul>
      </MaterialCard>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-footnote text-label-secondary">搜索</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="主播名、UID 或直播间号"
          aria-label="搜索要管理的主播"
          className="h-9 min-w-0 flex-1 basis-56 rounded-full bg-fill px-4 text-subhead text-label outline-none placeholder:text-label-tertiary focus-visible:ring-2 focus-visible:ring-ring sm:basis-72"
        />
        <span className="text-caption tabular-nums text-label-tertiary">
          {list.data ? `${formatCount(list.data.length)} 位` : ""}
        </span>
      </label>
      {content}
      <ClassificationDialog
        streamer={editing}
        taxonomy={taxonomy.data}
        onClose={() => setEditing(null)}
      />
    </div>
  )
}

/** 场次撤回 / 恢复。 */
function SessionAdmin() {
  const [filter, setFilter] = useState("")
  const [page, setPage] = useState(0)
  const list = useAdminSessionList({
    streamer: filter.trim() || undefined,
    offset: page * ADMIN_PAGE_SIZE,
    limit: ADMIN_PAGE_SIZE,
  })
  const withdraw = useWithdrawSession()
  const restore = useRestoreSession()

  const total = list.data?.total ?? 0
  const withdrawn = list.data?.withdrawn ?? 0
  const pageCount = Math.max(1, Math.ceil(total / ADMIN_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount - 1)

  const mutationError = withdraw.error ?? restore.error

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-footnote text-label-secondary">筛选</span>
        <input
          type="search"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value)
            setPage(0)
          }}
          placeholder="主播名、UID 或直播间号"
          aria-label="按主播筛选场次"
          className="h-9 min-w-0 flex-1 basis-56 rounded-full bg-fill px-4 text-subhead text-label outline-none placeholder:text-label-tertiary focus-visible:ring-2 focus-visible:ring-ring sm:basis-72"
        />
        <span className="text-caption tabular-nums text-label-tertiary">
          {list.data ? `${formatCount(total)} 场，其中 ${formatCount(withdrawn)} 场已撤回` : ""}
        </span>
      </label>

      {mutationError ? (
        <p role="alert" className="text-footnote text-danger">
          {mutationError.kind === "missing"
            ? "这一场已经不在了（可能刚被别处撤回）。"
            : `操作没有成功（${mutationError.message}）。`}
        </p>
      ) : null}

      {list.isPending ? (
        <StateView state="loading" rows={6} />
      ) : list.isError ? (
        <StateView
          state="error"
          title="场次列表没能加载"
          description={`归档服务返回了错误：${list.error.message}`}
          action={
            <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void list.refetch()}>
              重试
            </ChromeButton>
          }
        />
      ) : (list.data?.sessions.length ?? 0) === 0 ? (
        <StateView
          state="empty"
          title="没有匹配的场次"
          description="换个筛选条件试试，或者清空筛选查看全部。"
        />
      ) : (
        <>
          <MaterialCard as="div" className="overflow-hidden p-0">
            <ul role="list" className="flex flex-col gap-0.5 p-2">
              {(list.data?.sessions ?? []).map((session) => (
                <AdminSessionRow
                  key={session.session_id}
                  session={session}
                  busy={
                    (withdraw.isPending && withdraw.variables === session.session_id) ||
                    (restore.isPending && restore.variables === session.session_id)
                  }
                  onWithdraw={() => withdraw.mutate(session.session_id)}
                  onRestore={() => restore.mutate(session.session_id)}
                />
              ))}
            </ul>
          </MaterialCard>

          {pageCount > 1 ? (
            <nav aria-label="场次分页" className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-footnote tabular-nums text-label-tertiary">
                第 {currentPage + 1} / {pageCount} 页
              </p>
              <div className="flex items-center gap-2">
                <ChromeButton
                  icon={<ChevronLeft />}
                  aria-label="上一页"
                  disabled={currentPage <= 0}
                  onClick={() => setPage(currentPage - 1)}
                >
                  上一页
                </ChromeButton>
                <ChromeButton
                  icon={<ChevronRight />}
                  aria-label="下一页"
                  disabled={currentPage >= pageCount - 1}
                  onClick={() => setPage(currentPage + 1)}
                >
                  下一页
                </ChromeButton>
              </div>
            </nav>
          ) : null}
        </>
      )}
    </div>
  )
}

function AdminSessionRow({
  session,
  busy,
  onWithdraw,
  onRestore,
}: {
  session: AdminSessionSummary
  busy: boolean
  onWithdraw: () => void
  onRestore: () => void
}) {
  const withdrawn = session.withdrawn_at_ms !== null
  const day = formatDayLabel(formatArchiveDay(session.live_start_ms))

  return (
    <li
      className={cn(
        "flex flex-wrap items-start gap-x-3 gap-y-2 rounded-2xl px-3 py-2.5 sm:px-4",
        withdrawn ? "opacity-60" : "hover:bg-row-hover",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="truncate text-body font-semibold text-label">
            {session.title.trim() || "未填写标题的直播"}
          </span>
          {withdrawn ? (
            <span className="rounded-full bg-fill px-2 py-0.5 text-caption text-label-secondary">
              已撤回
            </span>
          ) : null}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-footnote text-label-secondary">
          <span className="truncate">{session.streamer_name}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {day} {formatTime(session.live_start_ms, false)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatCount(session.event_count)} 条事件</span>
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-caption tabular-nums text-label-tertiary">
          <ChromeLink
            href={`/sessions/${session.session_id}`}
            variant="bare"
            className="!h-7 !px-1.5 !text-caption !text-tint"
          >
            在公开站查看
          </ChromeLink>
          <span className="break-all">{session.session_id}</span>
        </p>
      </div>
      {withdrawn ? (
        <ChromeButton size="sm" icon={<Undo2 />} disabled={busy} onClick={onRestore}>
          恢复
        </ChromeButton>
      ) : (
        <ChromeButton size="sm" variant="filled" disabled={busy} onClick={onWithdraw}>
          撤回
        </ChromeButton>
      )}
    </li>
  )
}
