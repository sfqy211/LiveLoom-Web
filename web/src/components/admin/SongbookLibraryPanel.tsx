import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ChromeButton, MaterialCard, SearchField, StateView } from "@/components/glass"
import {
  useCreateLibrarySong,
  useDeleteLibrarySong,
  useLibrarySongs,
  useLookupLyrics,
  usePatchLibrarySong,
  type LibrarySongAdmin,
  type LibrarySongPatch,
  type LibrarySource,
  type LookupCandidate,
  type LookupProvider,
} from "@/lib/api"
import { formatDay, formatTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Check, Pencil, Plus, RotateCcw, Search, Trash2 } from "lucide-react"
import { useState, type FormEvent } from "react"
import { toast } from "sonner"
import {
  describeLibraryError,
  describeLookupError,
  LIBRARY_LIMITS,
  LOOKUP_PROVIDERS,
  lyricsPreview,
  SOURCE_LABELS,
  toLibrarySongInput,
  validateLibrarySong,
  type LibrarySongErrors,
  type LibrarySongForm,
} from "./songbook-copy"
import { SongbookStatsBar } from "./SongbookStatsBar"
import { useDebouncedValue } from "./use-debounced"
import { Field, SELECT_CLASS, TEXTAREA_CLASS } from "./Field"

type DialogState = { kind: "create" } | { kind: "edit" | "delete"; song: LibrarySongAdmin }

/** 输入框停顿这么久才真正去搜。 */
const SEARCH_DELAY_MS = 250

export interface SongbookLibraryPanelProps {
  /** 在主播工作区内展示时提示该曲库为全站共享。 */
  sharedHint?: boolean
}

/**
 * 曲库面板：统计、列表（搜索、加载更多）、添加 / 编辑 / 删除 / 停用。
 * 添加时可以用在线歌词源搜索候选，选中后把歌名、歌手、歌词填进表单再提交。
 */
export function SongbookLibraryPanel({ sharedHint }: SongbookLibraryPanelProps = {}) {
  const [input, setInput] = useState("")
  const query = useDebouncedValue(input.trim(), SEARCH_DELAY_MS) || undefined
  const [includeDisabled, setIncludeDisabled] = useState(false)
  const songs = useLibrarySongs({ q: query, includeDisabled })
  const [dialog, setDialog] = useState<DialogState>()
  const patch = usePatchLibrarySong()
  const remove = useDeleteLibrarySong()
  const busy = patch.isPending || remove.isPending

  function toggleDisabled(song: LibrarySongAdmin) {
    patch.mutate({ librarySongId: song.library_song_id, patch: { disabled: !song.disabled } }, {
      onSuccess: (updated) => toast.success(updated.disabled ? `已停用《${updated.title}》` : `已启用《${updated.title}》`),
      onError: (error) => toast.error(describeLibraryError(error)),
    })
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SongbookStatsBar />
      <MaterialCard className="min-w-0 p-0 sm:p-0">
        <div className="flex flex-wrap items-center gap-2 p-3 sm:p-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h2 className="text-body font-semibold text-label">曲库</h2>
            {sharedHint && (
              <span className="text-caption text-label-tertiary">
                全站共享歌词库，用于将直播字幕匹配为具体曲目。
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 basis-48 sm:max-w-sm">
            <SearchField
              aria-label="搜索曲库"
              placeholder="搜索歌名或歌手"
              value={input}
              onChange={setInput}
            />
          </div>
          <ChromeButton size="sm" aria-pressed={includeDisabled} onClick={() => setIncludeDisabled((value) => !value)}>
            显示已停用
          </ChromeButton>
          <ChromeButton variant="primary" size="sm" icon={<Plus />} className="sm:ml-auto" onClick={() => setDialog({ kind: "create" })}>
            添加歌曲
          </ChromeButton>
        </div>
        <div className="border-t border-separator">
          {songs.isPending ? (
            <StateView state="loading" rows={5} className="rounded-t-none border-0" />
          ) : songs.isError && songs.error ? (
            <StateView
              state="error"
              title="曲库没能取回来"
              description="请确认仍是管理员登录状态，或稍后重试。"
              action={<ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void songs.refetch()}>重试</ChromeButton>}
              className="rounded-t-none"
            />
          ) : songs.items.length === 0 ? (
            <StateView
              state="empty"
              title={input.trim() ? "没有找到这样的歌" : "曲库还是空的"}
              description={
                input.trim()
                  ? "没有歌名或歌手里带这个关键词的歌。可以换个关键词，或者直接添加。"
                  : "添加歌曲并填入歌词之后，演唱片段才能被识别成这些歌。"
              }
              className="rounded-t-none"
            />
          ) : (
            <>
              <ul role="list" className="divide-y divide-separator">
                {songs.items.map((song) => (
                  <LibraryRow
                    key={song.library_song_id}
                    song={song}
                    busy={busy}
                    onEdit={() => setDialog({ kind: "edit", song })}
                    onDelete={() => setDialog({ kind: "delete", song })}
                    onToggleDisabled={() => toggleDisabled(song)}
                  />
                ))}
              </ul>
              {songs.hasNextPage ? (
                <div className="flex justify-center border-t border-separator p-3">
                  <ChromeButton variant="filled" disabled={songs.isFetchingNextPage} onClick={songs.fetchNextPage}>
                    {songs.isFetchingNextPage ? "正在加载…" : "加载更多"}
                  </ChromeButton>
                </div>
              ) : songs.pages.length > 1 ? (
                <p role="status" className="p-3 text-center text-footnote text-label-tertiary">已经到底了</p>
              ) : null}
            </>
          )}
        </div>
      </MaterialCard>

      {dialog && dialog.kind !== "delete" && (
        <LibrarySongDialog key={dialog.kind === "edit" ? dialog.song.library_song_id : "create"} song={dialog.kind === "edit" ? dialog.song : undefined} onClose={() => setDialog(undefined)} />
      )}
      {dialog?.kind === "delete" && (
        <DeleteSongDialog song={dialog.song} onClose={() => setDialog(undefined)} />
      )}
    </div>
  )
}

function LibraryRow({ song, busy, onEdit, onDelete, onToggleDisabled }: {
  song: LibrarySongAdmin
  busy: boolean
  onEdit: () => void
  onDelete: () => void
  onToggleDisabled: () => void
}) {
  return (
    <li className="flex flex-wrap items-start gap-3 px-3 py-3 hover:bg-row-hover sm:px-4">
      <div className="min-w-0 flex-1 basis-64">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="break-all text-body font-semibold text-label">{song.title}</span>
          <span className="break-all text-footnote text-label-secondary">{song.artist}</span>
          {song.disabled && <span className="rounded-sm bg-fill px-1.5 py-0.5 text-caption text-label-secondary">已停用</span>}
        </p>
        <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-caption tabular-nums text-label-secondary">
          <span>来源 {SOURCE_LABELS[song.source]}</span>
          {song.language && <span>语种 {song.language}</span>}
          <span>
            匹配 {song.match_counts.total} 次 · 自动 {song.match_counts.auto} · 已确认 {song.match_counts.confirmed} · 待确认 {song.match_counts.review}
          </span>
          <span>更新于 {formatDay(song.updated_at_ms)} {formatTime(song.updated_at_ms, false)}</span>
        </p>
        {song.aliases.length > 0 && (
          <p className="mt-0.5 break-all text-caption text-label-tertiary">别名：{song.aliases.join("、")}</p>
        )}
        <p className="mt-1 line-clamp-2 break-all text-caption text-label-tertiary">{song.lyrics_preview}</p>
      </div>
      <div className="ml-auto flex flex-wrap items-center gap-1">
        <ChromeButton size="sm" icon={<Pencil />} disabled={busy} onClick={onEdit}>编辑</ChromeButton>
        <ChromeButton size="sm" aria-pressed={song.disabled} disabled={busy} onClick={onToggleDisabled}>
          {song.disabled ? "启用" : "停用"}
        </ChromeButton>
        <ChromeButton size="sm" icon={<Trash2 />} className="!text-danger" disabled={busy} onClick={onDelete}>删除</ChromeButton>
      </div>
    </li>
  )
}

/** 添加 / 编辑歌曲。编辑只带表单里的字段；这次选中了歌词候选的话再带上来源。 */
function LibrarySongDialog({ song, onClose }: { song?: LibrarySongAdmin; onClose: () => void }) {
  const [form, setForm] = useState<LibrarySongForm>(() => ({
    title: song?.title ?? "",
    artist: song?.artist ?? "",
    language: song?.language ?? "",
    aliases: song?.aliases.join("\n") ?? "",
    lyrics: song?.lyrics ?? "",
  }))
  const [errors, setErrors] = useState<LibrarySongErrors>({})
  const [provider, setProvider] = useState<LookupProvider>("lrclib")
  const [lookupArtist, setLookupArtist] = useState("")
  const [picked, setPicked] = useState<{ source: LibrarySource; source_key: string }>()
  const lookup = useLookupLyrics()
  const create = useCreateLibrarySong()
  const patchSong = usePatchLibrarySong()
  const saving = create.isPending || patchSong.isPending
  const failure = create.error ?? patchSong.error
  // 事件对象在更新函数执行时已经被回收（currentTarget 为 null），所以先取出值再进更新函数
  const update = (key: keyof LibrarySongForm) => (event: { currentTarget: { value: string } }) => {
    const value = event.currentTarget.value
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  function choose(candidate: LookupCandidate) {
    setForm((previous) => ({
      ...previous,
      title: candidate.title,
      artist: candidate.artist,
      lyrics: candidate.lyrics,
      language: previous.language || candidate.language || "",
    }))
    setPicked({ source: provider, source_key: candidate.source_key })
    setErrors({})
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const found = validateLibrarySong(form)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    const input = toLibrarySongInput(form, picked)
    if (song) {
      // 编辑不改来源：没选新候选时把 source 去掉，只提交表单里的字段。
      // 语种清空要发空串：后端把 null 当作「没给」，会保留原值。
      const { source, ...fields } = input
      const patch: LibrarySongPatch = {
        ...fields,
        language: input.language ?? "",
        ...(picked ? { source } : {}),
      }
      patchSong.mutate(
        { librarySongId: song.library_song_id, patch },
        {
          onSuccess: (updated) => {
            toast.success(`已保存《${updated.title}》`)
            onClose()
          },
          onError: (error) => toast.error(describeLibraryError(error)),
        },
      )
    } else {
      create.mutate(input, {
        onSuccess: (created) => {
          toast.success(`已添加《${created.title}》`)
          onClose()
        },
        onError: (error) => toast.error(describeLibraryError(error)),
      })
    }
  }

  const lyricsLength = form.lyrics.trim().length
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose() }}>
      <DialogContent showCloseButton={false} className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogTitle>{song ? `编辑《${song.title}》` : "添加歌曲"}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {song
            ? `来源：${SOURCE_LABELS[song.source]}。改动会在下一次识别时生效。`
            : "歌词用来和演唱区间内的字幕比对。可以从在线歌词源搜索，也可以直接粘贴。"}
        </DialogDescription>
        <form onSubmit={submit} className="grid min-w-0 gap-4 text-subhead">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="歌名" error={errors.title}>
              <Input value={form.title} maxLength={LIBRARY_LIMITS.title} disabled={saving} onChange={update("title")} placeholder="最多 200 个字符" />
            </Field>
            <Field label="歌手" error={errors.artist}>
              <Input value={form.artist} maxLength={LIBRARY_LIMITS.artist} disabled={saving} onChange={update("artist")} placeholder="可以留空" />
            </Field>
            <Field label="语种" error={errors.language} hint="如 zh、ja，可以留空">
              <Input value={form.language} maxLength={LIBRARY_LIMITS.language} disabled={saving} onChange={update("language")} />
            </Field>
            <Field label="别名" error={errors.aliases} hint={`一行一个，最多 ${LIBRARY_LIMITS.aliases} 个`}>
              <textarea rows={3} value={form.aliases} disabled={saving} onChange={update("aliases")} className={TEXTAREA_CLASS} />
            </Field>
          </div>

          <fieldset className="grid min-w-0 gap-2 rounded-xl border border-separator p-3">
            <legend className="px-1 text-footnote font-medium text-label">搜索歌词（可选）</legend>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="歌词源"
                className={SELECT_CLASS}
                value={provider}
                disabled={saving || lookup.isPending}
                onChange={(event) => setProvider(event.target.value as LookupProvider)}
              >
                {LOOKUP_PROVIDERS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
              <div className="min-w-0 flex-1 basis-40">
                <Input
                  aria-label="搜索用的歌手"
                  placeholder="歌手（可选，不填就用上面的歌手）"
                  value={lookupArtist}
                  disabled={saving || lookup.isPending}
                  onChange={(event) => setLookupArtist(event.target.value)}
                />
              </div>
              <ChromeButton
                size="sm"
                icon={<Search />}
                disabled={saving || lookup.isPending || !form.title.trim()}
                onClick={() => lookup.mutate({
                  provider,
                  title: form.title.trim(),
                  artist: lookupArtist.trim() || form.artist.trim() || undefined,
                })}
              >
                搜索歌词
              </ChromeButton>
            </div>
            <p className="text-caption text-label-secondary">
              用上面的歌名到在线歌词源里找候选；选中后歌名、歌手、歌词会填进表单，可以再修改。
            </p>
            {lookup.isPending && <p role="status" className="text-footnote text-label-secondary">正在搜索…</p>}
            {lookup.isError && <p role="alert" className="text-footnote text-danger">{describeLookupError(lookup.error)}</p>}
            {lookup.data && (
              lookup.data.candidates.length === 0 ? (
                <p role="status" className="text-footnote text-label-secondary">没有找到候选。可以换个歌名或歌手再搜，或直接粘贴歌词。</p>
              ) : (
                <ul aria-label="歌词候选" className="grid min-w-0 gap-1">
                  {lookup.data.candidates.map((candidate) => {
                    const chosen = picked?.source_key === candidate.source_key
                    return (
                      <li key={candidate.source_key}>
                        <button
                          type="button"
                          aria-pressed={chosen}
                          disabled={saving}
                          onClick={() => choose(candidate)}
                          className="flex w-full cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-left transition-colors hover:bg-row-hover aria-pressed:border-tint/60 aria-pressed:bg-tint/10 focus-visible:outline-tint"
                        >
                          <span className={cn("mt-0.5 shrink-0 text-tint", chosen ? "visible" : "invisible")} aria-hidden="true">
                            <Check className="size-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block break-all text-subhead">
                              <span className="font-semibold text-label">{candidate.title}</span>
                              <span className="text-label-secondary"> · {candidate.artist}</span>
                              {candidate.album && <span className="text-label-secondary"> · 《{candidate.album}》</span>}
                            </span>
                            <span className="mt-0.5 block break-all text-caption text-label-tertiary">{lyricsPreview(candidate.lyrics)}</span>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )
            )}
          </fieldset>

          <Field
            label="歌词"
            error={errors.lyrics}
            hint={`${lyricsLength} / ${LIBRARY_LIMITS.lyricsMax} 字符，至少 ${LIBRARY_LIMITS.lyricsMin} 个`}
          >
            <textarea rows={10} value={form.lyrics} disabled={saving} onChange={update("lyrics")} className={`${TEXTAREA_CLASS} font-mono`} />
          </Field>

          {failure && <p role="alert" className="text-footnote text-danger">{describeLibraryError(failure)}</p>}
          <div className="flex justify-end gap-2">
            <ChromeButton onClick={onClose} disabled={saving}>取消</ChromeButton>
            <ChromeButton type="submit" variant="primary" disabled={saving}>
              {saving ? "保存中…" : song ? "保存修改" : "确认添加"}
            </ChromeButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** 删除要二次确认：删掉之后，已经识别到这首歌的演唱会变回未识别。 */
function DeleteSongDialog({ song, onClose }: { song: LibrarySongAdmin; onClose: () => void }) {
  const remove = useDeleteLibrarySong()
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !remove.isPending) onClose() }}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogTitle>删除歌曲</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          确定删除《{song.title}》？删除后无法恢复；已经识别到这首歌的演唱会变回未识别，需要重新复核。
        </DialogDescription>
        {remove.isError && <p role="alert" className="text-footnote text-danger">{describeLibraryError(remove.error)}</p>}
        <div className="flex justify-end gap-2">
          <ChromeButton onClick={onClose} disabled={remove.isPending}>取消</ChromeButton>
          <ChromeButton
            variant="filled"
            className="!text-danger"
            disabled={remove.isPending}
            onClick={() => remove.mutate(song.library_song_id, {
              onSuccess: () => {
                toast.success(`已删除《${song.title}》`)
                onClose()
              },
              onError: (error) => toast.error(describeLibraryError(error)),
            })}
          >
            确认删除
          </ChromeButton>
        </div>
      </DialogContent>
    </Dialog>
  )
}
