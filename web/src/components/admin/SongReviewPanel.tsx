import { Link } from "@tanstack/react-router"
import { Check, RefreshCw, RotateCcw } from "lucide-react"
import { useId, useState, type FormEvent } from "react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ChromeButton, MaterialCard, StateView } from "@/components/glass"
import {
  useLibrarySongs,
  useSongMatch,
  useSongbookRescan,
  useSongbookReviews,
  type MatchAction,
  type ReviewItem,
  type ReviewStatus,
} from "@/lib/api"
import { formatArchiveDay } from "@danmaku-kit/ui/display"
import { formatDayLabel, formatDuration, formatTime } from "@/lib/format"
import { PERFORMANCE_TYPE_LABELS, describeSong } from "@/components/session/song-copy"
import { IdentificationBadge } from "@/components/songbook/IdentificationBadge"
import { absoluteStart, describeOffset } from "@/components/songbook/songbook-copy"
import { Field, SELECT_CLASS } from "./Field"
import {
  describeMatchError,
  describeMatchSuccess,
  describeRescanError,
  describeRescanResult,
  formatScore,
  RESCAN_SCOPES,
  REVIEW_STATUS_OPTIONS,
  validateRescan,
  type RescanScopeKind,
} from "./songbook-copy"
import { SongbookStatsBar } from "./SongbookStatsBar"
import { useDebouncedValue } from "./use-debounced"

/** 筛选框停顿这么久才真正去请求。 */
const FILTER_DELAY_MS = 250

export interface SongReviewPanelProps {
  /** 锁定某位主播 UID（在主播管理工作区中使用，隐藏手动 UID 输入框）。 */
  lockedUid?: string
}

/**
 * 演唱识别的复核面板：统计、筛选、每段演唱一张卡片。
 * 确认 / 纠正 / 驳回 / 重置之后刷新列表与统计；顶部可以按范围重新识别。
 */
export function SongReviewPanel({ lockedUid }: SongReviewPanelProps = {}) {
  const [status, setStatus] = useState<ReviewStatus>("review")
  const [uidInput, setUidInput] = useState("")
  const [keywordInput, setKeywordInput] = useState("")
  const debouncedUid = useDebouncedValue(uidInput.trim(), FILTER_DELAY_MS) || undefined
  const streamerUid = lockedUid || debouncedUid
  const q = useDebouncedValue(keywordInput.trim(), FILTER_DELAY_MS) || undefined
  const reviews = useSongbookReviews({ status, streamerUid, q })
  const [rescanOpen, setRescanOpen] = useState(false)

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <SongbookStatsBar />
      <MaterialCard className="p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-body font-semibold text-label">演唱识别</h2>
          <select
            aria-label="识别状态"
            className={SELECT_CLASS}
            value={status}
            onChange={(event) => setStatus(event.target.value as ReviewStatus)}
          >
            {REVIEW_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          {!lockedUid && (
            <Input
              aria-label="主播 UID"
              className="w-40"
              placeholder="主播 UID"
              inputMode="numeric"
              value={uidInput}
              onChange={(event) => setUidInput(event.target.value)}
            />
          )}
          <Input
            aria-label="关键词"
            className="min-w-48 flex-1"
            placeholder="关键词：歌名、场次标题"
            value={keywordInput}
            onChange={(event) => setKeywordInput(event.target.value)}
          />
          <ChromeButton variant="primary" size="sm" icon={<RefreshCw />} className="sm:ml-auto" onClick={() => setRescanOpen(true)}>
            重新识别
          </ChromeButton>
        </div>
        <p className="mt-2 text-caption text-label-secondary">
          每条是一段演唱。候选按得分排；「就是这首」确认得分最高的那个，「选这个」把它纠正成那一首。
        </p>
      </MaterialCard>

      {reviews.isPending ? (
        <StateView state="loading" rows={6} />
      ) : reviews.isError && reviews.error ? (
        <StateView
          state="error"
          title="复核列表没能取回来"
          description="请确认仍是管理员登录状态，或稍后重试。"
          action={<ChromeButton variant="filled" icon={<RotateCcw />} onClick={() => void reviews.refetch()}>重试</ChromeButton>}
        />
      ) : reviews.items.length === 0 ? (
        <StateView
          state="empty"
          title="没有需要复核的演唱"
          description={
            status === "review"
              ? "当前筛选下没有待确认的演唱。识别 worker 处理新上传的片段后，会出现在这里。"
              : "当前筛选下没有任何演唱。可以换个状态或清除筛选。"
          }
        />
      ) : (
        <>
          <div className="flex min-w-0 flex-col gap-3">
            {reviews.items.map((item) => (
              <ReviewCard key={item.song_id} item={item} />
            ))}
          </div>
          {reviews.hasNextPage ? (
            <div className="flex justify-center">
              <ChromeButton variant="filled" disabled={reviews.isFetchingNextPage} onClick={reviews.fetchNextPage}>
                {reviews.isFetchingNextPage ? "正在加载…" : "加载更多"}
              </ChromeButton>
            </div>
          ) : reviews.pages.length > 1 ? (
            <p role="status" className="text-center text-footnote text-label-tertiary">已经到底了</p>
          ) : null}
        </>
      )}

      {rescanOpen && <RescanDialog defaultUid={lockedUid} onClose={() => setRescanOpen(false)} />}
    </div>
  )
}

/** 一段演唱：在哪一场的哪一刻、报幕、字幕、识别结果、候选与操作。 */
function ReviewCard({ item }: { item: ReviewItem }) {
  const match = useSongMatch()
  const [correcting, setCorrecting] = useState(false)
  const [asrOpen, setAsrOpen] = useState(false)
  const headingId = useId()
  const asrId = useId()
  const at = absoluteStart(item.live_start_ms, item.start_ms)
  const busy = match.isPending
  const songLabel = describeSong(item)
  const type = PERFORMANCE_TYPE_LABELS[item.performance_type] ?? item.performance_type
  // 确认的是得分最高的候选；一个候选都没有时后端会回 409，按钮直接禁用
  const canConfirm = item.candidates.length > 0

  function act(action: MatchAction) {
    match.mutate({ songId: item.song_id, action }, {
      onSuccess: (result) => toast.success(describeMatchSuccess(action, result.identification)),
      onError: (error) => toast.error(describeMatchError(error)),
    })
  }

  return (
    <article aria-labelledby={headingId} className="material min-w-0 rounded-2xl p-3 sm:p-4">
      <h3 id={headingId} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-subhead">
        <span className="font-semibold text-label">{item.streamer_name.trim() || `UID ${item.streamer_uid}`}</span>
        <Link
          to="/sessions/$sessionId"
          params={{ sessionId: item.session_id }}
          search={{ at }}
          className="min-w-0 break-all text-tint hover:underline"
        >
          {item.session_title.trim() || "未填写标题的直播"}
        </Link>
      </h3>
      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-caption tabular-nums text-label-secondary">
        <span>{formatDayLabel(formatArchiveDay(at))} {formatTime(at, true)}</span>
        <span>{describeOffset(at - item.live_start_ms)}</span>
        <span>区间 {formatDuration(item.end_ms - item.start_ms)}</span>
        {type && <span>{type}</span>}
        {item.source_count > 1 && <span>{item.source_count} 个来源</span>}
        {item.song_ids.length > 1 && <span>合并 {item.song_ids.length} 段</span>}
      </p>
      {item.announced_title && (
        <p className="mt-1 text-footnote text-label-secondary">报幕：《{item.announced_title}》</p>
      )}

      <p className="mt-2 flex flex-wrap items-center gap-2 text-subhead">
        <IdentificationBadge status={item.identification.status} />
        {songLabel.title !== "演唱片段" && (
          <span className="min-w-0 break-all text-label">
            {songLabel.title}
            {songLabel.artist && <span className="text-label-secondary"> · {songLabel.artist}</span>}
          </span>
        )}
        {item.candidates.length > 0 && (
          <span className="text-caption tabular-nums text-label-tertiary">得分 {formatScore(item.candidates[0].score)}</span>
        )}
      </p>

      {item.asr_text ? (
        <div className="mt-2">
          <button
            type="button"
            className="cursor-pointer text-caption text-tint hover:underline"
            aria-expanded={asrOpen}
            aria-controls={asrId}
            onClick={() => setAsrOpen((value) => !value)}
          >
            {asrOpen ? "收起字幕" : `查看区间内字幕（${item.asr_chars} 字）`}
          </button>
          {asrOpen && (
            <pre id={asrId} className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-fill p-2.5 font-mono text-caption leading-relaxed text-label-secondary">
              {item.asr_text}
            </pre>
          )}
        </div>
      ) : (
        <p className="mt-2 text-caption text-label-tertiary">这一段没有字幕。</p>
      )}

      <h4 className="mt-3 text-footnote font-semibold text-label">候选</h4>
      {item.candidates.length === 0 ? (
        <p className="mt-1 text-footnote text-label-secondary">没有候选。可以在曲库里搜索后纠正，或者判定「都不是」。</p>
      ) : (
        <ol aria-label="候选歌曲" className="mt-1 grid min-w-0 gap-1">
          {item.candidates.map((candidate) => (
            <li key={candidate.library_song_id} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 basis-48 break-all text-subhead">
                <span className="text-label">{candidate.title}</span>
                <span className="text-label-secondary"> · {candidate.artist}</span>
                <span className="ml-2 text-caption tabular-nums text-label-tertiary">{formatScore(candidate.score)}</span>
              </span>
              <ChromeButton size="sm" icon={<Check />} disabled={busy} onClick={() => act({ action: "correct", library_song_id: candidate.library_song_id })}>
                选这个
              </ChromeButton>
            </li>
          ))}
        </ol>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <ChromeButton size="sm" variant="filled" disabled={busy || !canConfirm} onClick={() => act({ action: "confirm" })}>
          就是这首
        </ChromeButton>
        <ChromeButton size="sm" icon={<RefreshCw />} aria-expanded={correcting} disabled={busy} onClick={() => setCorrecting((value) => !value)}>
          搜索曲库纠正为…
        </ChromeButton>
        <ChromeButton size="sm" disabled={busy} onClick={() => act({ action: "reject" })}>
          都不是
        </ChromeButton>
        <ChromeButton size="sm" disabled={busy} onClick={() => act({ action: "reset" })}>
          重置
        </ChromeButton>
      </div>
      {match.isError && <p role="alert" className="mt-2 text-footnote text-danger">{describeMatchError(match.error)}</p>}
      {correcting && (
        <LibrarySearch
          busy={busy}
          onPick={(librarySongId) => {
            setCorrecting(false)
            act({ action: "correct", library_song_id: librarySongId })
          }}
        />
      )}
    </article>
  )
}

/** 纠正为曲库里的某一首：按关键词搜曲库（不含已停用），点一个就提交。 */
function LibrarySearch({ busy, onPick }: { busy: boolean; onPick: (librarySongId: string) => void }) {
  const [input, setInput] = useState("")
  const q = useDebouncedValue(input.trim(), FILTER_DELAY_MS) || undefined
  const results = useLibrarySongs({ q, limit: 20 })
  return (
    <div role="group" aria-label="搜索曲库纠正" className="mt-2 grid min-w-0 gap-2 rounded-lg bg-fill p-2">
      <Input
        aria-label="曲库关键词"
        placeholder="输入歌名或歌手搜索曲库"
        value={input}
        onChange={(event) => setInput(event.target.value)}
      />
      {results.isPending && <p role="status" className="text-footnote text-label-secondary">正在读取曲库…</p>}
      {results.isError && <p role="alert" className="text-footnote text-danger">曲库没能取回来，请稍后重试。</p>}
      {!results.isPending && !results.isError && results.items.length === 0 && (
        <p className="text-footnote text-label-secondary">没有匹配的歌。</p>
      )}
      {results.items.length > 0 && (
        <ul aria-label="曲库搜索结果" className="grid max-h-64 gap-1 overflow-y-auto">
          {results.items.map((song) => (
            <li key={song.library_song_id}>
              <ChromeButton
                size="sm"
                variant="plain"
                disabled={busy}
                onClick={() => onPick(song.library_song_id)}
                className="w-full justify-start [&>span]:min-w-0 [&>span]:truncate"
              >
                {song.title} · {song.artist}
              </ChromeButton>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 重新识别：选范围（某一场 / 某位主播 / 全部），结果用提示条展示。 */
function RescanDialog({ defaultUid, onClose }: { defaultUid?: string; onClose: () => void }) {
  const [scope, setScope] = useState<RescanScopeKind>("streamer")
  const [target, setTarget] = useState(defaultUid ?? "")
  const [attempted, setAttempted] = useState(false)
  const rescan = useSongbookRescan()
  const problem = validateRescan(scope, target)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAttempted(true)
    if (problem) return
    const value = target.trim()
    rescan.mutate(
      scope === "all" ? { scope: "all" }
        : scope === "session" ? { scope: "session", session_id: value.toLowerCase() }
          : { scope: "streamer", streamer_uid: value },
      {
        onSuccess: (outcome) => {
          toast.success(`已重新识别：${describeRescanResult(outcome)}`)
          onClose()
        },
        onError: (error) => toast.error(describeRescanError(error)),
      },
    )
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !rescan.isPending) onClose() }}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogTitle>重新识别</DialogTitle>
        <DialogDescription>
          把已上传的演唱片段重新和曲库比对。全部重扫会排队在后台处理，可以稍后回到这里看结果。
        </DialogDescription>
        <form onSubmit={submit} className="grid gap-3 text-subhead">
          <Field label="范围">
            <select aria-label="重扫范围" className={SELECT_CLASS} value={scope} disabled={rescan.isPending} onChange={(event) => {
              setScope(event.target.value as RescanScopeKind)
              setAttempted(false)
            }}>
              {RESCAN_SCOPES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </Field>
          {scope !== "all" && (
            <Field label={scope === "session" ? "场次 ID" : "主播 UID"} error={attempted ? problem : undefined}>
              <Input
                value={target}
                disabled={rescan.isPending}
                inputMode={scope === "session" ? "text" : "numeric"}
                placeholder={scope === "session" ? "UUID，可从场次页面的地址栏复制" : "纯数字"}
                onChange={(event) => setTarget(event.target.value)}
              />
            </Field>
          )}
          {rescan.isError && <p role="alert" className="text-footnote text-danger">{describeRescanError(rescan.error)}</p>}
          <div className="flex justify-end gap-2">
            <ChromeButton onClick={onClose} disabled={rescan.isPending}>取消</ChromeButton>
            <ChromeButton type="submit" variant="primary" disabled={rescan.isPending}>
              {rescan.isPending ? "提交中…" : "开始重扫"}
            </ChromeButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
