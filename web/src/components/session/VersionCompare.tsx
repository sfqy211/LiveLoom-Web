import { useState } from "react"
import { useQueries, useMutation, useQueryClient } from "@tanstack/react-query"
import { defaultClient } from "@/lib/api/client"
import type { Source } from "@/lib/api/schemas"
import { ChromeButton, ChromeSelect } from "@/components/glass"
import { formatTime } from "@/lib/format"

interface Props {
  sessionId: string
  viewer: string
  at: number
  sources: Source[]
  current: Source
  onChoose: (source: Source) => void
}

export function VersionCompare({ sessionId, viewer, at, sources, current, onChoose }: Props) {
  const [otherId, setOther] = useState("")
  const [reverse] = useState(() => Math.random() < 0.5)
  const options = sources.filter(s => s.run_id !== current.run_id)
  const other = options.find(s => s.run_id === otherId) ?? options[0]
  const pair = reverse ? [other, current] : [current, other]
  const from = Math.floor(at / 30_000) * 30_000
  const to = from + 30_000
  const queries = useQueries({ queries: pair.map(source => ({
    queryKey: ["admin", "compare", viewer, sessionId, source.run_id, from],
    queryFn: ({ signal }: { signal: AbortSignal }) => defaultClient.fetchSubtitles(sessionId, signal,
      { run_id: source.run_id, from_ms: from, to_ms: to }),
    gcTime: 0,
  })) })
  const client = useQueryClient()
  const vote = useMutation({
    onSuccess: () => void client.invalidateQueries({ queryKey: ["admin","sources",viewer,sessionId] }),
    mutationFn: (choice: string) => defaultClient.vote(sessionId, {
      first: pair[0].run_id, second: pair[1].run_id, start_ms: from, choice,
    }),
  })
  const [reveal, setReveal] = useState(false)
  const common = queries[0].data?.segments.some(a => queries[1].data?.segments.some(b =>
    a.start_ms < b.end_ms && b.start_ms < a.end_ms))
  const blocked = pair.some(r => r.own) || !common
  return <section aria-label="同段对比" className="my-3 grid gap-2 rounded-xl bg-fill p-3 text-footnote">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <strong>{formatTime(from,true)} – {formatTime(to,true)} · 同段字幕</strong>
      <ChromeSelect
        aria-label="另一版本"
        size="sm"
        value={other.run_id}
        onValueChange={(val) => {
          setOther(val)
          vote.reset()
          setReveal(false)
        }}
        options={options.map((s, i) => ({ value: s.run_id, label: `候选 ${i + 1}` }))}
      />
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      {pair.map((source,i) => <div key={source.run_id} className="min-w-0 rounded-lg bg-fill p-2">
        <strong>{i === 0 ? "A" : "B"}</strong>
        {queries[i].isLoading ? " 加载中…" : queries[i].error ? " 读取失败" :
          <p className="my-2 wrap-anywhere">{queries[i].data?.segments.map(s => s.text).join(" ") || "时段缺失"}</p>}
        {(reveal || vote.isSuccess) && <ChromeButton size="sm" onClick={() => onChoose(source)}>
          选用 {source.contributor_id.slice(0,6)} · {source.model}
        </ChromeButton>}
      </div>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {!blocked && !reveal && !vote.isSuccess && Object.entries({a:"偏好 A", b:"偏好 B", tie:"相近", timing:"时间错位", unclear:"无法判断"}).map(([key,name]) =>
        <ChromeButton key={key} size="sm" disabled={vote.isPending} onClick={() => vote.mutate(key)}>{name}</ChromeButton>)}
      {!reveal && !vote.isSuccess && <ChromeButton size="sm" onClick={() => setReveal(true)}>直接查看来源</ChromeButton>}
      {vote.isError && <span role="alert">投票未保存，请检查登录状态和共同时间段。</span>}
      {vote.data && <span role="status">已记录 · {vote.data.windows} 个片段，{vote.data.reviewers} 名评审
        {vote.data.preferences ? " · A / B 偏好票 " + vote.data.preferences.join(" / ") : " · 样本不足"}</span>}
    </div>
  </section>
}
