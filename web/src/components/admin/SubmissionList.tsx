import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChromeButton, MaterialCard, StateView } from "@/components/glass"
import { defaultClient as api } from "@/lib/api/client"
import { formatCount } from "@/lib/format"

function SubmissionDetail({ id }: { id: string }) {
  const details = useQuery({
    queryKey: ["admin", "submission", id],
    queryFn: () => api.submissionDetail(id),
  })
  if (details.isError) return <p role="alert">无法获取原始提交。</p>
  if (details.isPending) return <p role="status">正在读取提交…</p>
  return (
    <div className="mt-2 max-h-72 overflow-auto rounded-md bg-fill p-3 text-footnote">
      {details.data.events.map((event, index) => (
        <p key={index} className="break-words py-1">
          <span className="text-label-secondary">
            {new Date(event.timestamp * 1000).toLocaleString()} · {event.type} · {event.username}{" "}
          </span>
          {event.content}
        </p>
      ))}
      {details.data.summary != null && (
        <details>
          <summary className="cursor-pointer py-1">场次汇总</summary>
          <pre className="whitespace-pre-wrap break-all">{JSON.stringify(details.data.summary, null, 2)}</pre>
        </details>
      )}
    </div>
  )
}

export function SubmissionList({ sessionId, canManage }: { sessionId?: string; canManage: boolean }) {
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string>()
  const client = useQueryClient()
  const list = useQuery({
    queryKey: ["admin", "submissions", sessionId, page],
    queryFn: () => api.submissions(sessionId, page * 30),
  })
  const review = useMutation({
    mutationFn: ({ id, included }: { id: string; included: boolean }) => api.moderate(id, included),
    onSuccess: async () => {
      // 同一条事件可能被多个来源提交，最终统计由服务端重新合并。
      await client.invalidateQueries({
        predicate: ({ queryKey: [root, key] }) =>
          (root === "admin" && key !== "session") ||
          ["streamers", "sessions", "overview"].includes(String(root)),
      })
    },
  })

  if (list.isPending) return <StateView state="loading" rows={3} />
  if (list.isError)
    return (
      <StateView
        state="error"
        title="提交加载失败"
        description="请重新登录或重试。"
        action={<ChromeButton onClick={() => void list.refetch()}>重试</ChromeButton>}
      />
    )

  if (!list.data.items.length && !page) {
    return (
      <StateView
        state="empty"
        title="暂无提交记录"
        description={
          canManage
            ? "历史导入的数据可能没有独立的提交记录。"
            : "在「我的设备」中为录制端生成凭据，上传后即可在这里查看。"
        }
      />
    )
  }

  return (
    <div className="grid min-w-0 gap-3">
      {canManage && (
        <p className="text-footnote text-label-secondary">
          有效提交默认自动合并。撤回一份提交后，其他来源也提交过的事件仍会保留。
        </p>
      )}
      {review.isError && (
        <p className="text-danger" role="alert">
          合并状态更新失败，请检查提交是否存在内容冲突。
        </p>
      )}
      <MaterialCard className="min-w-0 divide-y divide-separator">
        {list.data.items.map((item) => (
          <article key={item.id} className="min-w-0 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="break-all text-subhead font-semibold">
                {item.username ?? "独立节点"} · {item.device ?? "来源未知"}
              </span>
              <span className="text-footnote text-label-secondary">
                {item.received_at_ms && new Date(item.received_at_ms).toLocaleString()}
                {item.event_count !== null && " · " + formatCount(item.event_count) + " 条事件"}
              </span>
              <span
                className={
                  item.included ? "text-footnote text-success" : "text-footnote text-label-secondary"
                }
              >
                {item.included === null ? "历史提交，无法拆分" : item.included ? "已合并" : "已排除"}
              </span>
            </div>
            {!sessionId && (
              <p className="mt-1 break-all text-subhead">
                {item.streamer} · {item.title || "未填写标题"}
              </p>
            )}
            <p className="mt-1 break-all text-caption text-label-tertiary select-all">批次 {item.id}</p>
            {item.device_id && (
              <p className="break-all text-caption text-label-tertiary select-all">设备 {item.device_id}</p>
            )}
            {item.included !== null && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-footnote text-label-secondary">
                  {item.sample || item.event_type}
                </p>
                <ChromeButton
                  size="sm"
                  aria-expanded={openId === item.id}
                  onClick={() => setOpenId(openId === item.id ? undefined : item.id)}
                >
                  {openId === item.id ? "收起" : "查看内容"}
                </ChromeButton>
                {canManage && (
                  <ChromeButton
                    size="sm"
                    variant="filled"
                    disabled={review.isPending}
                    onClick={() => review.mutate({ id: item.id, included: !item.included })}
                  >
                    {item.included ? "撤回合并" : "重新合并"}
                  </ChromeButton>
                )}
              </div>
            )}
            {openId === item.id && <SubmissionDetail id={item.id} />}
          </article>
        ))}
      </MaterialCard>
      {(page > 0 || list.data.has_more) && (
        <nav aria-label="提交分页" className="flex items-center justify-end gap-2 text-footnote">
          第 {page + 1} 页
          <ChromeButton disabled={!page} onClick={() => setPage(page - 1)}>
            上一页
          </ChromeButton>
          <ChromeButton disabled={!list.data.has_more} onClick={() => setPage(page + 1)}>
            下一页
          </ChromeButton>
        </nav>
      )}
    </div>
  )
}
