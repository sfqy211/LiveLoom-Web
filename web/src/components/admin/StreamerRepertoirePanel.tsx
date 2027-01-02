import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ChromeButton, MaterialCard, SearchField, SegmentedControl, StateView } from "@/components/glass"
import {
  useAdminRepertoire,
  useCreateRepertoireSong,
  useDeleteRepertoireSong,
  useImportRepertoire,
  usePatchRepertoireSong,
  useSongbookOccurrences,
  useStreamerList,
  useSyncRepertoire,
  useUpdateRepertoireSettings,
  type RepertoireAdminSong,
  type RepertoireDisplayMode,
  type RepertoireSettings,
  type RepertoireSource,
} from "@/lib/api"
import { formatCount, formatDay, formatDayLabel, formatTime } from "@/lib/format"
import { streamerName } from "@/components/streamers/presenters"
import { absoluteStart, describeOffset } from "@/components/songbook/songbook-copy"
import { Link } from "@tanstack/react-router"
import {
  ArrowUpRight,
  Download,
  EyeOff,
  History,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Star,
  Trash2,
  Upload,
} from "lucide-react"
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react"
import { toast } from "sonner"
import { Field, SELECT_CLASS, TEXTAREA_CLASS } from "./Field"
import {
  describeRepertoireError,
  normalizeClipUrl,
  parseRepertoireFile,
  parseRepertoireText,
  parseTags,
  REPERTOIRE_CSV_TEMPLATE,
  REPERTOIRE_LIMITS,
  REPERTOIRE_SOURCE_LABELS,
  validateRepertoireSong,
  type ParsedImportResult,
  type RepertoireSongErrors,
  type RepertoireSongForm,
} from "./repertoire-import"
import { useDebouncedValue } from "./use-debounced"

export interface StreamerRepertoirePanelProps {
  /** 锁定某位主播 UID（在主播管理工作区中使用，隐藏顶部主播选择器）。 */
  lockedUid?: string
  /** 锁定模式下的主播显示名。 */
  streamerTitle?: string
  /** 从主播列表跳转进来时预先选中的 UID。 */
  initialUid?: string
  onSelectUid?: (uid: string | undefined) => void
}

type DialogState =
  | { kind: "create" }
  | { kind: "edit"; song: RepertoireAdminSong }
  | { kind: "delete"; song: RepertoireAdminSong }
  | { kind: "import" }
  | { kind: "history"; song: RepertoireAdminSong }

const SOURCE_FILTERS: ReadonlyArray<{ value: "all" | RepertoireSource; label: string }> = [
  { value: "all", label: "全部来源" },
  { value: "manual", label: "手工录入" },
  { value: "import", label: "批量导入" },
  { value: "recognized", label: "识别收录" },
]

const DISPLAY_MODE_OPTIONS: ReadonlyArray<{ value: RepertoireDisplayMode; label: string }> = [
  { value: "all", label: "全量展示" },
  { value: "paginated", label: "分页展示" },
]

const DEFAULT_SETTINGS: RepertoireSettings = { display_mode: "all", page_size: 30 }

/** 管理端「主播歌单」面板：按主播维护会唱歌单（手工增删改、文件导入、历史识别同步、查看演唱记录）。 */
export function StreamerRepertoirePanel({
  lockedUid,
  streamerTitle,
  initialUid,
  onSelectUid,
}: StreamerRepertoirePanelProps) {
  const streamers = useStreamerList({ admin: true }, { enabled: !lockedUid })
  const [selectedUid, setSelectedUid] = useState<string>(() => initialUid ?? "")
  const [customUid, setCustomUid] = useState("")
  const effectiveUid = lockedUid || selectedUid || streamers.data?.[0]?.streamer_uid || ""

  const [input, setInput] = useState("")
  const query = useDebouncedValue(input.trim(), 200) || undefined
  const [sourceFilter, setSourceFilter] = useState<"all" | RepertoireSource>("all")
  const [includeHidden, setIncludeHidden] = useState(false)
  const [dialog, setDialog] = useState<DialogState>()

  const repertoire = useAdminRepertoire(effectiveUid || undefined, {
    q: query,
    source: sourceFilter === "all" ? undefined : sourceFilter,
    includeHidden,
  })
  const sync = useSyncRepertoire(effectiveUid)
  const patch = usePatchRepertoireSong(effectiveUid)
  const remove = useDeleteRepertoireSong(effectiveUid)
  const busy = sync.isPending || patch.isPending || remove.isPending

  function chooseUid(uid: string) {
    setSelectedUid(uid)
    setCustomUid("")
    onSelectUid?.(uid || undefined)
  }

  function applyCustomUid(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const uid = customUid.trim()
    if (!/^\d{1,20}$/.test(uid)) {
      toast.error("请输入有效的数字 UID。")
      return
    }
    setSelectedUid(uid)
    onSelectUid?.(uid)
  }

  function handleSync() {
    if (!effectiveUid) return
    sync.mutate(undefined, {
      onSuccess: (res) => {
        if (res.added === 0 && res.linked === 0) {
          toast.info(`已同步：暂无新增曲目（共 ${res.total} 首）。`)
        } else {
          toast.success(`同步完成：新增 ${res.added} 首，自动关联 ${res.linked} 首，共 ${res.total} 首。`)
        }
      },
      onError: (error) => toast.error(describeRepertoireError(error)),
    })
  }

  function toggleHidden(song: RepertoireAdminSong) {
    patch.mutate(
      { id: song.id, patch: { hidden: !song.hidden } },
      {
        onSuccess: (updated) =>
          toast.success(updated.hidden ? `已隐藏《${updated.title}》` : `已恢复《${updated.title}》`),
        onError: (error) => toast.error(describeRepertoireError(error)),
      },
    )
  }

  const currentStreamer = lockedUid
    ? undefined
    : streamers.data?.find((s) => s.streamer_uid === effectiveUid)
  const summary = repertoire.data
  const currentSettings = summary?.settings ?? DEFAULT_SETTINGS
  const headingTitle = streamerTitle
    ? `${streamerTitle}的歌单`
    : currentStreamer
      ? `${streamerName(currentStreamer)}的歌单`
      : `UID ${effectiveUid} 的歌单`

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {!lockedUid && (
        <MaterialCard className="p-3 sm:p-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-0 flex-1 basis-56">
              <label className="grid gap-1">
                <span className="text-footnote text-label-secondary">选择主播</span>
                <select
                  aria-label="选择主播"
                  className={SELECT_CLASS}
                  value={currentStreamer ? effectiveUid : ""}
                  onChange={(event) => chooseUid(event.currentTarget.value)}
                >
                  {!currentStreamer && effectiveUid && (
                    <option value="">自定义 UID：{effectiveUid}</option>
                  )}
                  {(streamers.data ?? []).map((s) => (
                    <option key={s.streamer_uid} value={s.streamer_uid}>
                      {streamerName(s)}（UID {s.streamer_uid}）
                    </option>
                  ))}
                  {!streamers.data?.length && <option value="">暂无已收录主播</option>}
                </select>
              </label>
            </div>
            <form onSubmit={applyCustomUid} className="flex flex-wrap items-end gap-2">
              <label className="grid gap-1">
                <span className="text-footnote text-label-secondary">或输入 UID</span>
                <Input
                  aria-label="输入主播 UID"
                  placeholder="例如 433351"
                  value={customUid}
                  onChange={(event) => setCustomUid(event.currentTarget.value)}
                  className="w-40 tabular-nums"
                />
              </label>
              <ChromeButton type="submit" size="sm" variant="filled">
                切换
              </ChromeButton>
            </form>
          </div>

          {summary && effectiveUid && (
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-separator pt-3 text-footnote tabular-nums text-label-secondary">
              <span>
                启用中 <strong className="font-semibold text-label">{formatCount(summary.active_count)}</strong> 首
              </span>
              <span>手工 {formatCount(summary.manual_count)}</span>
              <span>导入 {formatCount(summary.import_count)}</span>
              <span>识别收录 {formatCount(summary.recognized_count)}</span>
              {summary.hidden_count > 0 && <span>已隐藏 {formatCount(summary.hidden_count)}</span>}
            </div>
          )}
        </MaterialCard>
      )}

      {!effectiveUid ? (
        <StateView
          state="empty"
          title="请先选择一位主播"
          description="从上方下拉框选择已收录的主播，或直接输入 B 站数字 UID 开始维护会唱歌单。"
        />
      ) : (
        <MaterialCard className="min-w-0 p-0 sm:p-0">
          <div className="flex flex-wrap items-center gap-2 p-3 sm:p-4">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="text-body font-semibold text-label">
                {headingTitle}
              </h2>
              {lockedUid && summary && (
                <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption tabular-nums text-label-secondary">
                  <span>
                    启用中 <strong className="font-semibold text-label">{formatCount(summary.active_count)}</strong> 首
                  </span>
                  <span>手工 {formatCount(summary.manual_count)}</span>
                  <span>导入 {formatCount(summary.import_count)}</span>
                  <span>识别收录 {formatCount(summary.recognized_count)}</span>
                  {summary.hidden_count > 0 && <span>已隐藏 {formatCount(summary.hidden_count)}</span>}
                </p>
              )}
            </div>
            <div className="min-w-0 flex-1 basis-44 sm:max-w-xs">
              <SearchField
                aria-label="搜索主播歌单"
                placeholder="搜索歌名、歌手、标签或备注"
                value={input}
                onChange={setInput}
              />
            </div>
            <select
              aria-label="来源筛选"
              className={`${SELECT_CLASS} h-9 min-w-28 text-footnote`}
              value={sourceFilter}
              onChange={(event) => setSourceFilter(event.currentTarget.value as "all" | RepertoireSource)}
            >
              {SOURCE_FILTERS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <ChromeButton
              size="sm"
              aria-pressed={includeHidden}
              onClick={() => setIncludeHidden((value) => !value)}
            >
              显示已隐藏
            </ChromeButton>
            <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
              <ChromeButton
                size="sm"
                icon={<RefreshCw className={sync.isPending ? "animate-spin" : undefined} />}
                disabled={busy}
                onClick={handleSync}
              >
                从历史演唱同步
              </ChromeButton>
              <ChromeButton
                size="sm"
                icon={<Upload />}
                disabled={busy}
                onClick={() => setDialog({ kind: "import" })}
              >
                批量导入
              </ChromeButton>
              <ChromeButton
                variant="primary"
                size="sm"
                icon={<Plus />}
                disabled={busy}
                onClick={() => setDialog({ kind: "create" })}
              >
                添加歌曲
              </ChromeButton>
            </div>
          </div>

          <RepertoireSettingsBar
            key={`${effectiveUid}:${currentSettings.display_mode}:${currentSettings.page_size}`}
            uid={effectiveUid}
            settings={currentSettings}
          />

          <div className="border-t border-separator">
            {repertoire.isPending ? (
              <StateView state="loading" rows={5} className="rounded-t-none border-0" />
            ) : repertoire.isError && repertoire.error ? (
              <StateView
                state="error"
                title="歌单没能取回来"
                description={describeRepertoireError(repertoire.error)}
                action={
                  <ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void repertoire.refetch()}>
                    重试
                  </ChromeButton>
                }
                className="rounded-t-none"
              />
            ) : repertoire.data.items.length === 0 ? (
              <StateView
                state="empty"
                title={query || sourceFilter !== "all" ? "没有符合条件的歌曲" : "歌单还是空的"}
                description={
                  query || sourceFilter !== "all"
                    ? "换个关键词或筛选条件试试。"
                    : "可以手动添加、导入 CSV/TXT/JSON 文件，或点击「从历史演唱同步」把已识别的歌曲加入歌单。"
                }
                className="rounded-t-none"
              />
            ) : (
              <ul role="list" className="divide-y divide-separator">
                {repertoire.data.items.map((song) => (
                  <RepertoireRow
                    key={song.id}
                    song={song}
                    busy={busy}
                    onEdit={() => setDialog({ kind: "edit", song })}
                    onDelete={() => setDialog({ kind: "delete", song })}
                    onToggleHidden={() => toggleHidden(song)}
                    onViewHistory={() => setDialog({ kind: "history", song })}
                  />
                ))}
              </ul>
            )}
          </div>
        </MaterialCard>
      )}

      {dialog?.kind === "create" && effectiveUid && (
        <RepertoireSongDialog
          uid={effectiveUid}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog?.kind === "edit" && effectiveUid && (
        <RepertoireSongDialog
          key={dialog.song.id}
          uid={effectiveUid}
          song={dialog.song}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog?.kind === "delete" && effectiveUid && (
        <DeleteRepertoireDialog
          uid={effectiveUid}
          song={dialog.song}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog?.kind === "import" && effectiveUid && (
        <ImportRepertoireDialog
          uid={effectiveUid}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog?.kind === "history" && effectiveUid && dialog.song.library_song_id && (
        <RepertoireHistoryDialog
          uid={effectiveUid}
          song={dialog.song}
          onClose={() => setDialog(undefined)}
        />
      )}
    </div>
  )
}

function RepertoireSettingsBar({
  uid,
  settings,
}: {
  uid: string
  settings: RepertoireSettings
}) {
  const [mode, setMode] = useState<RepertoireDisplayMode>(settings.display_mode)
  const [pageSizeInput, setPageSizeInput] = useState(String(settings.page_size))
  const updateSettings = useUpdateRepertoireSettings(uid)

  const parsedSize = Number(pageSizeInput)
  const validSize = Number.isInteger(parsedSize) && parsedSize >= 10 && parsedSize <= 200
  const dirty = mode !== settings.display_mode || (mode === "paginated" && parsedSize !== settings.page_size)
  const canSave = dirty && !updateSettings.isPending && (mode === "all" || validSize)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!canSave) return
    updateSettings.mutate(
      mode === "paginated"
        ? { display_mode: "paginated", page_size: parsedSize }
        : { display_mode: "all", page_size: settings.page_size },
      {
        onSuccess: () => toast.success("已保存歌单展示设置"),
        onError: (error) => toast.error(describeRepertoireError(error)),
      },
    )
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-separator px-3 py-2.5 sm:px-4"
    >
      <span className="text-footnote text-label-secondary">公开页展示</span>
      <SegmentedControl
        aria-label="歌单展示方式"
        mode="buttons"
        size="sm"
        options={DISPLAY_MODE_OPTIONS}
        value={mode}
        onChange={setMode}
      />
      {mode === "paginated" && (
        <label className="flex items-center gap-1.5 text-footnote text-label-secondary">
          <Input
            type="number"
            min={10}
            max={200}
            aria-label="每页数量"
            value={pageSizeInput}
            disabled={updateSettings.isPending}
            onChange={(event) => setPageSizeInput(event.currentTarget.value)}
            className="h-9 w-20 tabular-nums"
          />
          <span>首 / 页（10–200）</span>
        </label>
      )}
      <ChromeButton type="submit" size="sm" variant="filled" disabled={!canSave}>
        {updateSettings.isPending ? "保存中…" : "保存设置"}
      </ChromeButton>
      {mode === "paginated" && !validSize && (
        <p role="alert" className="text-caption text-danger">
          请输入 10 到 200 之间的整数
        </p>
      )}
      {updateSettings.isError && (
        <p role="alert" className="text-caption text-danger">
          {describeRepertoireError(updateSettings.error)}
        </p>
      )}
    </form>
  )
}

function RepertoireRow({
  song,
  busy,
  onEdit,
  onDelete,
  onToggleHidden,
  onViewHistory,
}: {
  song: RepertoireAdminSong
  busy: boolean
  onEdit: () => void
  onDelete: () => void
  onToggleHidden: () => void
  onViewHistory: () => void
}) {
  return (
    <li className="flex flex-wrap items-start gap-3 px-3 py-3 hover:bg-row-hover sm:px-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="break-all text-body font-semibold text-label">{song.title}</span>
          {song.artist && (
            <span className="break-all text-footnote text-label-secondary">{song.artist}</span>
          )}
          {song.featured && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-tint/15 px-1.5 py-0.5 text-caption font-medium text-tint">
              <Star className="size-3 fill-current" aria-hidden="true" />
              招牌
            </span>
          )}
          {song.language && (
            <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">
              {song.language}
            </span>
          )}
          <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">
            {REPERTOIRE_SOURCE_LABELS[song.source]}
          </span>
          {song.hidden && (
            <span className="inline-flex items-center gap-1 rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-tertiary">
              <EyeOff className="size-3" aria-hidden="true" />
              已隐藏
            </span>
          )}
        </p>

        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption tabular-nums text-label-secondary">
          {song.library_song_id && song.sing_count > 0 ? (
            <button
              type="button"
              onClick={onViewHistory}
              className="inline-flex cursor-pointer items-center gap-1 rounded-sm text-tint hover:underline focus-visible:outline-tint"
            >
              <History className="size-3" aria-hidden="true" />
              已唱 {formatCount(song.sing_count)} 次 · {formatCount(song.session_count)} 场
              {song.last_sung_at_ms !== null && (
                <span>（最近 {formatDayLabel(formatDay(song.last_sung_at_ms))}）</span>
              )}
            </button>
          ) : (
            <span className="text-label-tertiary">
              {song.library_song_id ? "已关联曲库 · 暂无演唱记录" : "未关联曲库"}
            </span>
          )}
          {song.tags.length > 0 && <span>标签：{song.tags.join("、")}</span>}
          {song.clip_url && (
            <a
              href={song.clip_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-tint hover:underline focus-visible:outline-tint"
            >
              歌切
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </a>
          )}
        </div>
        {song.remark && (
          <p className="mt-0.5 break-all text-caption text-label-tertiary">{song.remark}</p>
        )}
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-1">
        <ChromeButton size="sm" icon={<Pencil />} disabled={busy} onClick={onEdit}>
          编辑
        </ChromeButton>
        {song.hidden ? (
          <ChromeButton size="sm" disabled={busy} onClick={onToggleHidden}>
            恢复
          </ChromeButton>
        ) : song.source === "recognized" ? (
          <ChromeButton size="sm" icon={<EyeOff />} disabled={busy} onClick={onDelete}>
            隐藏
          </ChromeButton>
        ) : (
          <ChromeButton size="sm" icon={<Trash2 />} className="!text-danger" disabled={busy} onClick={onDelete}>
            删除
          </ChromeButton>
        )}
      </div>
    </li>
  )
}

function RepertoireSongDialog({
  uid,
  song,
  onClose,
}: {
  uid: string
  song?: RepertoireAdminSong
  onClose: () => void
}) {
  const [form, setForm] = useState<RepertoireSongForm>(() => ({
    title: song?.title ?? "",
    artist: song?.artist ?? "",
    language: song?.language ?? "",
    tags: song?.tags.join("，") ?? "",
    remark: song?.remark ?? "",
    clip_url: song?.clip_url ?? "",
    featured: song?.featured ?? false,
  }))
  const [errors, setErrors] = useState<RepertoireSongErrors>({})
  const create = useCreateRepertoireSong(uid)
  const patch = usePatchRepertoireSong(uid)
  const saving = create.isPending || patch.isPending
  const failure = create.error ?? patch.error

  const update = (key: "title" | "artist" | "language" | "tags" | "remark" | "clip_url") => (
    event: { currentTarget: { value: string } },
  ) => {
    const value = event.currentTarget.value
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = validateRepertoireSong(form)
    setErrors(found)
    if (Object.keys(found).length > 0) return

    const tags = parseTags(form.tags)
    const language = form.language.trim()
    const clipUrl = form.clip_url.trim() ? normalizeClipUrl(form.clip_url) ?? form.clip_url.trim() : ""
    const payload = {
      title: form.title.trim(),
      artist: form.artist.trim(),
      language: song ? language : language || undefined,
      tags,
      remark: form.remark.trim(),
      clip_url: song ? clipUrl : clipUrl || undefined,
      featured: form.featured,
    }

    if (song) {
      patch.mutate(
        { id: song.id, patch: payload },
        {
          onSuccess: (updated) => {
            toast.success(`已保存《${updated.title}》`)
            onClose()
          },
          onError: (error) => toast.error(describeRepertoireError(error)),
        },
      )
    } else {
      create.mutate(payload, {
        onSuccess: (created) => {
          toast.success(`已添加《${created.title}》`)
          onClose()
        },
        onError: (error) => toast.error(describeRepertoireError(error)),
      })
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent showCloseButton={false} className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogTitle>{song ? `编辑《${song.title}》` : "添加歌单曲目"}</DialogTitle>
        <DialogDescription>
          维护这位主播会唱的歌。若曲库中存在同名同歌手的歌曲，保存时会自动关联历史演唱记录。
        </DialogDescription>
        <form onSubmit={submit} className="grid min-w-0 gap-3 text-subhead">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="歌名" error={errors.title}>
              <Input
                value={form.title}
                maxLength={REPERTOIRE_LIMITS.title}
                disabled={saving}
                onChange={update("title")}
                placeholder="必填"
              />
            </Field>
            <Field label="歌手" error={errors.artist}>
              <Input
                value={form.artist}
                maxLength={REPERTOIRE_LIMITS.artist}
                disabled={saving}
                onChange={update("artist")}
                placeholder="可以留空"
              />
            </Field>
            <Field label="语种" error={errors.language} hint="如 zh、ja、en">
              <Input
                value={form.language}
                maxLength={REPERTOIRE_LIMITS.language}
                disabled={saving}
                onChange={update("language")}
                placeholder="可以留空"
              />
            </Field>
            <Field label="标签" error={errors.tags} hint="用逗号、顿号或斜杠分隔">
              <Input
                value={form.tags}
                disabled={saving}
                onChange={update("tags")}
                placeholder="例如 华语，抒情"
              />
            </Field>
          </div>
          <Field label="歌切链接" error={errors.clip_url} hint="可选，填写 B 站视频链接或 BV 号">
            <Input
              value={form.clip_url}
              maxLength={REPERTOIRE_LIMITS.clipUrl}
              disabled={saving}
              onChange={update("clip_url")}
              placeholder="https://www.bilibili.com/video/BV... 或 BV 号"
            />
          </Field>
          <Field label="备注" error={errors.remark} hint="如点歌要求、降调说明，最多 300 字符">
            <textarea
              rows={3}
              value={form.remark}
              maxLength={REPERTOIRE_LIMITS.remark}
              disabled={saving}
              onChange={update("remark")}
              className={TEXTAREA_CLASS}
            />
          </Field>
          <label className="flex cursor-pointer items-center gap-2 text-subhead text-label">
            <input
              type="checkbox"
              checked={form.featured}
              disabled={saving}
              onChange={(event) => setForm((prev) => ({ ...prev, featured: event.currentTarget.checked }))}
              className="size-4 accent-tint"
            />
            设为招牌推荐（歌单默认置顶）
          </label>
          {failure && <p role="alert" className="text-footnote text-danger">{describeRepertoireError(failure)}</p>}
          <div className="flex justify-end gap-2">
            <ChromeButton onClick={onClose} disabled={saving}>
              取消
            </ChromeButton>
            <ChromeButton type="submit" variant="primary" disabled={saving}>
              {saving ? "保存中…" : song ? "保存修改" : "确认添加"}
            </ChromeButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function DeleteRepertoireDialog({
  uid,
  song,
  onClose,
}: {
  uid: string
  song: RepertoireAdminSong
  onClose: () => void
}) {
  const remove = useDeleteRepertoireSong(uid)
  const isRecognized = song.source === "recognized"
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !remove.isPending) onClose() }}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogTitle>{isRecognized ? "隐藏已识别曲目" : "删除曲目"}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {isRecognized
            ? `确定隐藏《${song.title}》？隐藏后公开歌单不再展示它，下次识别或普通同步也不会重新加回；你随时可以切到「显示已隐藏」恢复。`
            : `确定从歌单中删除《${song.title}》？删除后无法恢复（历史演唱记录本身不受影响）。`}
        </DialogDescription>
        {remove.isError && <p role="alert" className="text-footnote text-danger">{describeRepertoireError(remove.error)}</p>}
        <div className="flex justify-end gap-2">
          <ChromeButton onClick={onClose} disabled={remove.isPending}>
            取消
          </ChromeButton>
          <ChromeButton
            variant="filled"
            className={isRecognized ? undefined : "!text-danger"}
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(
                { id: song.id },
                {
                  onSuccess: () => {
                    toast.success(isRecognized ? `已隐藏《${song.title}》` : `已删除《${song.title}》`)
                    onClose()
                  },
                  onError: (error) => toast.error(describeRepertoireError(error)),
                },
              )
            }
          >
            {remove.isPending ? "处理中…" : isRecognized ? "确认隐藏" : "确认删除"}
          </ChromeButton>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function ImportRepertoireDialog({ uid, onClose }: { uid: string; onClose: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [filename, setFilename] = useState<string>()
  const [rawText, setRawText] = useState("")
  const [fileParsed, setFileParsed] = useState<ParsedImportResult | null>(null)
  const [readingFile, setReadingFile] = useState(false)
  const [mode, setMode] = useState<"merge" | "overwrite">("merge")
  const importer = useImportRepertoire(uid)

  const parsed = useMemo(
    () => fileParsed ?? parseRepertoireText(rawText, filename),
    [fileParsed, rawText, filename],
  )
  const tooMany = parsed.items.length > REPERTOIRE_LIMITS.importMax

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ""
    if (!file) return
    setFilename(file.name)
    setReadingFile(true)
    try {
      const lower = file.name.toLowerCase()
      const isSpreadsheet = lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".ods")
      if (isSpreadsheet) {
        const result = await parseRepertoireFile(file)
        setRawText("")
        setFileParsed(result)
      } else {
        const result = await parseRepertoireFile(file)
        setFileParsed(result)
        // 纯文本 / CSV / JSON 同时填入文本框方便检查修改
        const preview = await file.text()
        setRawText(preview)
      }
    } catch {
      toast.error("读取文件失败，请确认是有效的 Excel / CSV / TXT / JSON 文件。")
      setFileParsed(null)
    } finally {
      setReadingFile(false)
    }
  }

  function downloadTemplate() {
    const blob = new Blob([REPERTOIRE_CSV_TEMPLATE], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = "歌单导入模板.csv"
    link.click()
    URL.revokeObjectURL(url)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (parsed.items.length === 0 || tooMany) return
    importer.mutate(
      { mode, items: parsed.items },
      {
        onSuccess: (res) => {
          toast.success(
            `导入完成：新增 ${res.imported}，更新 ${res.updated}，跳过 ${res.skipped}${res.invalid > 0 ? `，无效 ${res.invalid}` : ""}。`,
          )
          onClose()
        },
        onError: (error) => toast.error(describeRepertoireError(error)),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !importer.isPending) onClose() }}>
      <DialogContent showCloseButton={false} className="max-h-[90svh] overflow-y-auto sm:max-w-3xl">
        <DialogTitle>批量导入歌单</DialogTitle>
        <DialogDescription>
          支持 Excel（.xlsx / .xls）、CSV、TSV、JSON 文件，或直接粘贴文本（每行「歌名 - 歌手」或仅「歌名」）。单次最多 {REPERTOIRE_LIMITS.importMax} 首。
        </DialogDescription>
        <form onSubmit={submit} className="grid min-w-0 gap-4 text-subhead">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xls,.ods,.csv,.tsv,.txt,.json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain,application/json"
              className="hidden"
              onChange={(event) => void handleFileChange(event)}
            />
            <ChromeButton
              size="sm"
              icon={<Upload />}
              disabled={importer.isPending || readingFile}
              onClick={() => fileRef.current?.click()}
            >
              {readingFile ? "解析中…" : "选择文件"}
            </ChromeButton>
            <ChromeButton
              size="sm"
              icon={<Download />}
              disabled={importer.isPending}
              onClick={downloadTemplate}
            >
              下载 CSV 模板
            </ChromeButton>
            {filename && (
              <span className="truncate text-caption text-label-secondary">已读取：{filename}</span>
            )}
            <div className="ml-auto flex items-center gap-2">
              <span className="text-caption text-label-secondary">冲突处理</span>
              <select
                aria-label="冲突处理"
                className={`${SELECT_CLASS} h-9 min-w-28 text-footnote`}
                value={mode}
                disabled={importer.isPending}
                onChange={(event) => setMode(event.currentTarget.value as "merge" | "overwrite")}
              >
                <option value="merge">跳过已有</option>
                <option value="overwrite">覆盖已有</option>
              </select>
            </div>
          </div>

          <Field
            label="粘贴歌单内容（或由文件自动填充）"
            hint="兼容 9 列导出表头：序号、歌名、歌手、语言、曲风、付费、大航海、歌切、备注（自动将曲风/付费/大航海转为标签，BV 号自动转为歌切链接）"
          >
            <textarea
              rows={6}
              value={rawText}
              disabled={importer.isPending || readingFile}
              onChange={(event) => {
                setFilename(undefined)
                setFileParsed(null)
                setRawText(event.currentTarget.value)
              }}
              placeholder={fileParsed?.format === "xlsx" ? "已读取 Excel 文件，如需改为粘贴文本请直接在此输入" : "夜曲 - 周杰伦\n晴天 - 周杰伦\nLemon - 米津玄師"}
              className={`${TEXTAREA_CLASS} font-mono text-footnote`}
            />
          </Field>

          {parsed.format !== "empty" && (
            <div className="rounded-lg border border-separator p-3">
              <p className="text-footnote text-label-secondary">
                识别到 <strong className="font-semibold text-label">{parsed.items.length}</strong> 首待导入曲目
                {parsed.format === "xlsx" && <span className="ml-1">（Excel）</span>}
                {parsed.errors.length > 0 && (
                  <span className="ml-2 text-danger">· {parsed.errors.length} 行存在问题</span>
                )}
                {tooMany && (
                  <span className="ml-2 text-danger">· 超出单次上限 {REPERTOIRE_LIMITS.importMax} 首</span>
                )}
              </p>
              {parsed.errors.length > 0 && (
                <ul className="mt-1.5 list-inside list-disc text-caption text-danger">
                  {parsed.errors.slice(0, 5).map((err) => (
                    <li key={err}>{err}</li>
                  ))}
                </ul>
              )}
              {parsed.items.length > 0 && (
                <div className="mt-2 max-h-48 overflow-auto">
                  <table className="w-full text-left text-caption">
                    <thead className="border-b border-separator text-label-tertiary">
                      <tr>
                        <th className="py-1 pr-2 font-medium">歌名</th>
                        <th className="py-1 pr-2 font-medium">歌手</th>
                        <th className="py-1 pr-2 font-medium">语言</th>
                        <th className="py-1 pr-2 font-medium">标签</th>
                        <th className="py-1 pr-2 font-medium">歌切</th>
                        <th className="py-1 font-medium">备注</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-separator/60 text-label-secondary">
                      {parsed.items.slice(0, 10).map((item, idx) => (
                        <tr key={`${item.title}:${item.artist ?? ""}:${idx}`}>
                          <td className="py-1 pr-2 font-medium text-label">{item.title}</td>
                          <td className="py-1 pr-2">{item.artist || "—"}</td>
                          <td className="py-1 pr-2">{item.language || "—"}</td>
                          <td className="py-1 pr-2">{item.tags?.join("、") || "—"}</td>
                          <td className="py-1 pr-2">{item.clip_url ? "有" : "—"}</td>
                          <td className="py-1">{item.remark || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {parsed.items.length > 10 && (
                    <p className="mt-1 text-caption text-label-tertiary">
                      仅预览前 10 首，实际将导入 {parsed.items.length} 首。
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {importer.isError && (
            <p role="alert" className="text-footnote text-danger">
              {describeRepertoireError(importer.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <ChromeButton onClick={onClose} disabled={importer.isPending}>
              取消
            </ChromeButton>
            <ChromeButton
              type="submit"
              variant="primary"
              disabled={importer.isPending || readingFile || parsed.items.length === 0 || tooMany}
            >
              {importer.isPending ? "导入中…" : `导入 ${parsed.items.length} 首`}
            </ChromeButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RepertoireHistoryDialog({
  uid,
  song,
  onClose,
}: {
  uid: string
  song: RepertoireAdminSong
  onClose: () => void
}) {
  const occurrences = useSongbookOccurrences(song.library_song_id!, { streamerUid: uid })
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent showCloseButton={false} className="max-h-[85svh] overflow-y-auto sm:max-w-lg">
        <DialogTitle>《{song.title}》的演唱记录</DialogTitle>
        <DialogDescription>
          {song.artist ? `${song.artist} · ` : ""}共演唱 {formatCount(song.sing_count)} 次，覆盖 {formatCount(song.session_count)} 场直播。
        </DialogDescription>
        {occurrences.isPending ? (
          <StateView state="loading" rows={3} className="p-0 shadow-none" />
        ) : occurrences.isError && occurrences.error ? (
          <p role="alert" className="text-footnote text-danger">
            {describeRepertoireError(occurrences.error)}
          </p>
        ) : occurrences.items.length === 0 ? (
          <p className="text-footnote text-label-secondary">暂未找到可回看的演唱记录。</p>
        ) : (
          <ol className="divide-y divide-separator border-y border-separator">
            {occurrences.items.map((occ) => {
              const at = absoluteStart(occ.live_start_ms, occ.start_ms)
              return (
                <li key={`${occ.session_id}:${occ.start_ms}`}>
                  <Link
                    to="/sessions/$sessionId"
                    params={{ sessionId: occ.session_id }}
                    search={{ at }}
                    className="flex items-center gap-2 py-2.5 text-left transition-colors hover:bg-row-hover"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-subhead font-medium text-label">
                        {occ.session_title}
                      </span>
                      <span className="mt-0.5 block text-caption tabular-nums text-label-secondary">
                        {formatDayLabel(formatDay(occ.live_start_ms))} {formatTime(at, false)} · {describeOffset(at - occ.live_start_ms)}
                      </span>
                    </span>
                    <ArrowUpRight className="size-4 shrink-0 text-label-tertiary" aria-hidden="true" />
                  </Link>
                </li>
              )
            })}
          </ol>
        )}
        <div className="flex justify-end">
          <ChromeButton onClick={onClose}>关闭</ChromeButton>
        </div>
      </DialogContent>
    </Dialog>
  )
}
