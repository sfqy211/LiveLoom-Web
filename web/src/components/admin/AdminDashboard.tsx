import {
  ChromeButton,
  ChromeLink,
  GlassLayer,
  MaterialCard,
  PageContainer,
  SegmentedControl,
  StateView,
  TopBar,
} from "@/components/glass"
import { Input } from "@/components/ui/input"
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
import { ArrowUpRight, ChevronLeft, ChevronRight, House, LogOut, RotateCcw, Undo2 } from "lucide-react"
import { useState, type FormEvent, type ReactNode } from "react"
import type { Account } from "@/lib/api/schemas"
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog"
import { AnnouncementsPanel } from "./AnnouncementsPanel"
import { DefaultRoomsPanel } from "./DefaultRoomsPanel"
import { AccountsPanel, AuditPanel, DevicesPanel, PasswordPanel, AccountLabel } from "./AccountPanels"
import { SubmissionList } from "./SubmissionList"
import { SongbookLibraryPanel } from "./SongbookLibraryPanel"
import { SongReviewPanel } from "./SongReviewPanel"
import { StreamerRepertoirePanel } from "./StreamerRepertoirePanel"
import { Classification } from "@/components/streamers/Classification"
import { StreamerSearch } from "@/components/overview/StreamerSearch"
import { StreamerAvatar } from "@/components/streamers/StreamerAvatar"
import { ClassificationDialog } from "@/components/streamers/ClassificationDialog"
import { describeStreamerError, streamerName } from "@/components/streamers/presenters"

/** 管理面板的顶层页签。全站共享歌词库（曲库）独立置于顶层，主播相关内容收口在「主播管理」之下。 */
type Panel =
  | "archive" | "songbook" | "submissions" | "devices" | "rooms" | "announcements" | "accounts" | "audit" | "password"

/** 主播工作区（及全站视图）内的子页签。 */
export type AdminScopeTab = "sessions" | "repertoire" | "reviews"

const STREAMER_TABS: ReadonlyArray<{ value: AdminScopeTab; label: string }> = [
  { value: "sessions", label: "场次" },
  { value: "repertoire", label: "歌单" },
  { value: "reviews", label: "演唱识别" },
]

const ALL_ARCHIVE_TABS: ReadonlyArray<{ value: AdminScopeTab; label: string }> = [
  { value: "sessions", label: "场次" },
  { value: "reviews", label: "演唱识别" },
]

export interface AdminDashboardProps {
  account: Account
  /** 空值展示主播列表，all 展示全站内容管理，其余为精确的主播 UID。 */
  scope?: string
  /** 当前工作区内的子页签。 */
  tab?: AdminScopeTab
  onSelect: (scope?: string, tab?: AdminScopeTab) => void
  onLogout: () => void
}

export function AdminDashboard({ account, scope, tab, onSelect, onLogout }: AdminDashboardProps) {
  const canManage = account.role !== "contributor"
  const isSuper = account.role === "super_admin"
  const [panel, setPanel] = useState<Panel>(canManage ? "archive" : "submissions")
  const tabs: { id: Panel; label: string; visible: boolean }[] = [
    { id: "archive", label: "主播管理", visible: canManage },
    { id: "songbook", label: "曲库", visible: canManage },
    { id: "submissions", label: canManage ? "提交记录" : "我的提交", visible: true },
    { id: "devices", label: isSuper ? "录制设备" : "我的设备", visible: true },
    { id: "announcements", label: "公告管理", visible: isSuper },
    { id: "rooms", label: "默认房间", visible: isSuper },
    { id: "accounts", label: "账号管理", visible: isSuper },
    { id: "audit", label: "操作日志", visible: isSuper },
    { id: "password", label: "修改密码", visible: true },
  ]
  function selectArchive(nextScope?: string, nextTab?: AdminScopeTab) {
    setPanel("archive")
    onSelect(nextScope, nextTab)
  }
  const showingDirectory = panel === "archive" && scope === undefined
  const uid = scope === "all" ? undefined : scope
  const activeTab: AdminScopeTab =
    scope === "all" && tab === "repertoire" ? "sessions" : (tab ?? "sessions")
  const [editing, setEditing] = useState<StreamerSummary | null>(null)

  return (
    <>
      <TopBar
        leading={
          <ChromeLink href="/" variant="bare" icon={<House />} aria-label="回到公开站">
            <span className="hidden sm:inline">回到公开站</span>
          </ChromeLink>
        }
        nav={
          canManage ? (
            <nav aria-label="管理导航" className="chrome-nav">
              <GlassLayer />
              <button type="button" aria-pressed={showingDirectory} onClick={() => selectArchive()}>
                选择主播
              </button>
              <button
                type="button"
                aria-pressed={panel === "archive" && scope === "all"}
                onClick={() => selectArchive("all")}
              >
                全部场次
              </button>
            </nav>
          ) : (
            <span className="text-subhead font-semibold">贡献中心</span>
          )
        }
        controls={
          <ChromeButton
            variant="glass"
            size="sm"
            icon={<LogOut />}
            aria-label="退出登录"
            onClick={onLogout}
            className="!px-2"
          >
            <span className="hidden sm:inline">退出</span>
          </ChromeButton>
        }
      />
      <PageContainer>
        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <h1 className="text-title-2 text-label sm:text-large-title">
              {canManage ? "管理面板" : "我的录制"}
            </h1>
            <AccountLabel account={account} />
          </div>
          {panel === "archive" && canManage && (
            <div className="w-full max-w-2xl">
              <StreamerSearch admin onOpenStreamer={selectArchive} />
            </div>
          )}
        </div>
        <nav aria-label="账号导航" className="account-nav mb-4">
          <GlassLayer />
          {tabs
            .filter((tab) => tab.visible)
            .map((tab) => (
              <button
                type="button"
                key={tab.id}
                aria-pressed={panel === tab.id}
                onClick={() => (tab.id === "archive" && uid ? selectArchive() : setPanel(tab.id))}
              >
                {tab.label}
              </button>
            ))}
        </nav>
        {panel === "archive" &&
          canManage &&
          (scope === undefined ? (
            <StreamerAdmin onSelect={(targetUid) => selectArchive(targetUid)} onEdit={setEditing} />
          ) : uid ? (
            <StreamerWorkspace
              key={uid}
              uid={uid}
              tab={activeTab}
              onTabChange={(nextTab) => selectArchive(uid, nextTab)}
              onEdit={setEditing}
            />
          ) : (
            <AllArchiveWorkspace
              tab={activeTab}
              onTabChange={(nextTab) => selectArchive("all", nextTab)}
              onEdit={setEditing}
            />
          ))}
        {panel === "songbook" && canManage && <SongbookLibraryPanel sharedHint />}
        {panel === "submissions" && <SubmissionList canManage={canManage} />}
        {panel === "devices" && <DevicesPanel />}
        {panel === "announcements" && isSuper && <AnnouncementsPanel />}
        {panel === "rooms" && isSuper && <DefaultRoomsPanel />}
        {panel === "accounts" && isSuper && <AccountsPanel account={account} />}
        {panel === "audit" && isSuper && <AuditPanel />}
        {panel === "password" && <PasswordPanel onChanged={onLogout} />}
        {editing && canManage && <EditStreamer streamer={editing} onClose={() => setEditing(null)} />}
      </PageContainer>
    </>
  )
}

function EditStreamer({ streamer, onClose }: { streamer: StreamerSummary; onClose: () => void }) {
  const taxonomy = useStreamerTaxonomy()
  return <ClassificationDialog streamer={streamer} taxonomy={taxonomy.data} onClose={onClose} />
}

interface StreamerAdminProps {
  onSelect: (uid: string) => void
  onEdit: (streamer: StreamerSummary) => void
}

function StreamerAdmin({ onSelect, onEdit }: StreamerAdminProps) {
  const list = useStreamerList({ admin: true })
  const [customUid, setCustomUid] = useState("")
  const [uidError, setUidError] = useState<string | null>(null)

  function enterByUid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = customUid.trim()
    if (!/^\d{1,20}$/.test(trimmed)) {
      setUidError("请输入有效的 B 站数字 UID。")
      return
    }
    setUidError(null)
    onSelect(trimmed)
  }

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
      <StateView state="empty" title="还没有收录主播" description="收录第一场直播后，主播会出现在这里。" />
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
                    <Classification
                      org={streamer.org}
                      division={streamer.division}
                      className="overflow-hidden"
                    />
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
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-body font-semibold text-label">主播列表</h2>
          {list.data ? (
            <span className="text-footnote text-label-secondary">{formatCount(list.data.length)} 位</span>
          ) : null}
        </div>
        <form onSubmit={enterByUid} className="flex flex-wrap items-center gap-2 sm:ml-auto">
          <Input
            aria-label="输入未收录主播 UID"
            placeholder="输入未收录主播 UID"
            inputMode="numeric"
            value={customUid}
            onChange={(event) => {
              setCustomUid(event.currentTarget.value)
              if (uidError) setUidError(null)
            }}
            className="h-9 w-44 tabular-nums"
          />
          <ChromeButton type="submit" size="sm" variant="filled">
            进入
          </ChromeButton>
        </form>
      </div>
      {uidError && <p role="alert" className="text-footnote text-danger">{uidError}</p>}
      <p className="text-caption text-label-secondary">
        点击任意主播进入其管理工作区，统一管理该主播的场次、歌单与演唱识别。
      </p>
      {content}
    </div>
  )
}

/** 单个主播的内容管理工作区：统一头部 + 场次 / 歌单 / 演唱识别 / 曲库。 */
function StreamerWorkspace({
  uid,
  tab,
  onTabChange,
  onEdit,
}: {
  uid: string
  tab: AdminScopeTab
  onTabChange: (next: AdminScopeTab) => void
  onEdit: (streamer: StreamerSummary) => void
}) {
  const directory = useStreamerList({ admin: true, q: uid })
  const streamer = directory.data?.find((item) => item.streamer_uid === uid)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ChromeLink href="/admin" icon={<ChevronLeft />} size="sm">
          返回主播列表
        </ChromeLink>
        {streamer ? <StreamerAvatar src={streamer.avatar_url} /> : null}
        <h2 className="min-w-0 break-all text-body font-semibold text-label">
          {streamer ? streamerName(streamer) : "UID " + uid}
        </h2>
        <span className="text-footnote tabular-nums text-label-secondary">UID {uid}</span>
        {streamer ? (
          <>
            <Classification org={streamer.org} division={streamer.division} className="overflow-hidden" />
            <ChromeButton size="sm" variant="filled" onClick={() => onEdit(streamer)}>
              编辑归属
            </ChromeButton>
          </>
        ) : null}
        <ChromeLink
          href={`/streamers/${uid}`}
          variant="bare"
          size="sm"
          icon={<ArrowUpRight />}
          className="sm:ml-auto !text-tint"
        >
          公开站主页
        </ChromeLink>
      </div>

      <SegmentedControl
        aria-label="主播内容导航"
        mode="buttons"
        size="sm"
        options={STREAMER_TABS}
        value={tab}
        onChange={onTabChange}
      />

      {tab === "sessions" && <SessionAdmin uid={uid} embedded onEdit={onEdit} />}
      {tab === "repertoire" && (
        <StreamerRepertoirePanel
          key={uid}
          lockedUid={uid}
          streamerTitle={streamer ? streamerName(streamer) : undefined}
        />
      )}
      {tab === "reviews" && <SongReviewPanel key={uid} lockedUid={uid} />}
    </div>
  )
}

/** 全站内容管理工作区（TopBar「全部场次」进入）：场次 / 演唱识别 / 曲库。 */
function AllArchiveWorkspace({
  tab,
  onTabChange,
  onEdit,
}: {
  tab: AdminScopeTab
  onTabChange: (next: AdminScopeTab) => void
  onEdit: (streamer: StreamerSummary) => void
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-body font-semibold text-label">全部场次</h2>
        <SegmentedControl
          aria-label="全站内容导航"
          mode="buttons"
          size="sm"
          options={ALL_ARCHIVE_TABS}
          value={tab}
          onChange={onTabChange}
        />
      </div>

      {tab === "sessions" && <SessionAdmin embedded onEdit={onEdit} />}
      {tab === "reviews" && <SongReviewPanel />}
    </div>
  )
}

/** 场次撤回 / 恢复。 */
function SessionAdmin({
  uid,
  embedded,
  onEdit,
}: {
  uid?: string
  embedded?: boolean
  onEdit: (streamer: StreamerSummary) => void
}) {
  // 用最近的主播档案作为标题，翻到旧场次时仍保持同一个名字。
  const directory = useStreamerList({ admin: true, q: uid }, { enabled: Boolean(uid) && !embedded })
  const streamer = directory.data?.find((item) => item.streamer_uid === uid)
  const [page, setPage] = useState(0)
  const list = useAdminSessionList({
    uid,
    offset: page * ADMIN_PAGE_SIZE,
    limit: ADMIN_PAGE_SIZE,
  })
  const [reviewing, setReviewing] = useState<AdminSessionSummary | null>(null)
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
      {embedded ? (
        list.data ? (
          <p className="text-footnote tabular-nums text-label-secondary">
            {formatCount(total)} 场，其中 {formatCount(withdrawn)} 场已撤回
          </p>
        ) : null
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {uid && (
            <ChromeLink href="/admin" icon={<ChevronLeft />} size="sm">
              返回主播列表
            </ChromeLink>
          )}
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
      )}

      {reviewing && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setReviewing(null)
          }}
        >
          <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-3xl">
            <DialogTitle>场次提交</DialogTitle>
            <DialogDescription>
              {reviewing.streamer_name} · {reviewing.title}
            </DialogDescription>
            <SubmissionList canManage sessionId={reviewing.session_id} />
          </DialogContent>
        </Dialog>
      )}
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
                  onReview={() => setReviewing(session)}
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
  onReview,
  onWithdraw,
  onRestore,
}: {
  session: AdminSessionSummary
  busy: boolean
  onReview: () => void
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
          {session.merge_empty && <span className="text-caption text-label-secondary">暂无合并数据</span>}
          {withdrawn ? (
            <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">已撤回</span>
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
          {!withdrawn && !session.merge_empty ? (
            <ChromeLink
              href={`/sessions/${session.session_id}`}
              variant="bare"
              className="!h-7 !px-0 !text-caption !text-tint"
            >
              在公开站查看
            </ChromeLink>
          ) : null}
          <span className="min-w-0 truncate select-all" title={session.session_id}>
            {session.session_id}
          </span>
        </div>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <ChromeButton size="sm" onClick={onReview}>
          查看提交
        </ChromeButton>
        {withdrawn ? (
          <ChromeButton size="sm" icon={<Undo2 />} disabled={busy} onClick={onRestore}>
            恢复
          </ChromeButton>
        ) : (
          <ChromeButton size="sm" variant="filled" disabled={busy} onClick={onWithdraw}>
            撤回
          </ChromeButton>
        )}
      </div>
    </li>
  )
}
