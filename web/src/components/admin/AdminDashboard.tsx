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
import { ChevronLeft, ChevronRight, House, LogOut, RotateCcw, Undo2 } from "lucide-react"
import { useState, type ReactNode } from "react"
import { Classification } from "@/components/streamers/Classification"
import { StreamerSearch } from "@/components/overview/StreamerSearch"
import { StreamerAvatar } from "@/components/streamers/StreamerAvatar"
import { ClassificationDialog } from "@/components/streamers/ClassificationDialog"
import { describeStreamerError, streamerName } from "@/components/streamers/presenters"

export interface AdminDashboardProps {
  /** 空值展示名录，all 展示全部场次，其余为精确的主播 UID。 */
  scope?: string
  onSelect: (scope?: string) => void
  onLogout: () => void
}

export function AdminDashboard({ scope, onSelect, onLogout }: AdminDashboardProps) {
  const uid = scope === "all" ? undefined : scope
  const [editing, setEditing] = useState<StreamerSummary | null>(null)
  const taxonomy = useStreamerTaxonomy()

  return (
    <>
      <TopBar
        leading={
          <ChromeLink href="/" variant="bare" icon={<House />} aria-label="回到公开站">
            <span className="hidden sm:inline">回到公开站</span>
          </ChromeLink>
        }
        nav={
          <nav aria-label="管理导航" className="flex items-center gap-0.5">
            <ChromeButton
              variant="bare"
              aria-pressed={scope !== "all"}
              onClick={() => onSelect()}
              className={cn("!px-2 !text-footnote sm:!px-3", scope !== "all" && "!bg-row-active font-semibold")}
            >
              选择主播
            </ChromeButton>
            <ChromeButton
              variant="bare"
              aria-pressed={scope === "all"}
              onClick={() => onSelect("all")}
              className={cn("!px-2 !text-footnote sm:!px-3", scope === "all" && "!bg-row-active font-semibold")}
            >
              全部场次
            </ChromeButton>
          </nav>
        }
        controls={
          <ChromeButton icon={<LogOut />} aria-label="退出登录" onClick={onLogout} className="!px-2">
            <span className="hidden sm:inline">退出</span>
          </ChromeButton>
        }
      />
      <PageContainer>
        <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <h1 className="shrink-0 text-title-2 text-label sm:text-large-title">管理面板</h1>
          <div className="w-full max-w-2xl">
            <StreamerSearch admin onOpenStreamer={onSelect} />
          </div>
        </div>
        {scope === undefined ? (
          <StreamerAdmin onSelect={onSelect} onEdit={setEditing} />
        ) : (
          <SessionAdmin key={scope} uid={uid} onEdit={setEditing} />
        )}
        <ClassificationDialog
          streamer={editing}
          taxonomy={taxonomy.data}
          onClose={() => setEditing(null)}
        />
      </PageContainer>
    </>
  )
}

interface StreamerAdminProps {
  onSelect: (uid: string) => void
  onEdit: (streamer: StreamerSummary) => void
}

function StreamerAdmin({ onSelect, onEdit }: StreamerAdminProps) {
  const list = useStreamerList({ admin: true })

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
  } else if (list.data.length === 0) {
    content = (
      <StateView
        state="empty"
        title="还没有收录主播"
        description="收录第一场直播后，主播会出现在这里。"
      />
    )
  } else {
    content = (
      <MaterialCard as="div" className="overflow-hidden p-0 sm:p-0">
        <ul role="list" className="divide-y divide-separator">
          {list.data.map((streamer) => (
            <li
              key={streamer.streamer_uid}
              className="flex items-center gap-2 px-3 hover:bg-row-hover sm:gap-4 sm:px-4"
            >
              <button
                type="button"
                onClick={() => onSelect(streamer.streamer_uid)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 text-left focus-visible:ring-2 focus-visible:ring-ring"
              >
                <StreamerAvatar src={streamer.avatar_url} />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="truncate text-body font-semibold text-label">
                      {streamerName(streamer)}
                    </span>
                    <Classification org={streamer.org} division={streamer.division} className="overflow-hidden" />
                  </span>
                  <span className="mt-0.5 block break-all text-caption tabular-nums text-label-secondary">
                    UID {streamer.streamer_uid} · 房间 {streamer.room_id}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-footnote tabular-nums text-tint">
                  {formatCount(streamer.session_count)} 场
                  <ChevronRight className="size-4" aria-hidden="true" />
                </span>
              </button>
              <ChromeButton size="sm" variant="filled" onClick={() => onEdit(streamer)}>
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
      <div className="flex items-baseline gap-2">
        <h2 className="text-body font-semibold text-label">主播列表</h2>
        {list.data ? (
          <span className="text-footnote text-label-secondary">{formatCount(list.data.length)} 位</span>
        ) : null}
      </div>
      {content}
    </div>
  )
}

/** 场次撤回 / 恢复。 */
function SessionAdmin({ uid, onEdit }: { uid?: string; onEdit: (streamer: StreamerSummary) => void }) {
  // 用最近的主播档案作为标题，翻到旧场次时仍保持同一个名字。
  const directory = useStreamerList({ admin: true, q: uid }, { enabled: Boolean(uid) })
  const streamer = directory.data?.find((item) => item.streamer_uid === uid)
  const [page, setPage] = useState(0)
  const list = useAdminSessionList({
    uid,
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

  const changePage = (next: number) => {
    setPage(next)
    window.scrollTo({ top: 0 })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {streamer ? <StreamerAvatar src={streamer.avatar_url} /> : null}
        <h2 className="min-w-0 break-all text-body font-semibold text-label">
          {streamer ? streamerName(streamer) : uid ? "UID " + uid : "全部场次"}
        </h2>
        {streamer ? (
          <>
            <span className="text-footnote tabular-nums text-label-secondary">UID {uid}</span>
            <Classification org={streamer.org} division={streamer.division} className="overflow-hidden" />
            <ChromeButton size="sm" variant="filled" onClick={() => onEdit(streamer)}>
              编辑归属
            </ChromeButton>
          </>
        ) : null}
        {list.data ? (
          <span className="text-footnote tabular-nums text-label-secondary sm:ml-auto">
            {formatCount(total)} 场，其中 {formatCount(withdrawn)} 场已撤回
          </span>
        ) : null}
      </div>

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
          description={uid ? "可以重新选择主播，或查看全部场次。" : "暂时还没有收录直播场次。"}
        />
      ) : (
        <>
          <MaterialCard as="div" className="overflow-hidden p-0 sm:p-0">
            <ul role="list" className="divide-y divide-separator">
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
                  onClick={() => changePage(currentPage - 1)}
                >
                  上一页
                </ChromeButton>
                <ChromeButton
                  icon={<ChevronRight />}
                  aria-label="下一页"
                  disabled={currentPage >= pageCount - 1}
                  onClick={() => changePage(currentPage + 1)}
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
        "flex items-center gap-3 px-3 py-3 sm:px-4",
        withdrawn ? "bg-fill/30" : "hover:bg-row-hover",
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="break-all text-body font-semibold text-label">
            {session.title.trim() || "未填写标题的直播"}
          </span>
          {withdrawn ? (
            <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">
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
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 text-caption tabular-nums text-label-tertiary">
          {!withdrawn ? (
            <ChromeLink
              href={`/sessions/${session.session_id}`}
              variant="bare"
              className="!h-7 !px-0 !text-caption !text-tint"
            >
              在公开站查看
            </ChromeLink>
          ) : null}
          <span className="min-w-0 truncate select-all" title={session.session_id}>{session.session_id}</span>
        </div>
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
