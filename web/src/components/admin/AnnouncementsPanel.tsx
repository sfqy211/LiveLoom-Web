import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Pencil, Plus, Trash2 } from "lucide-react"
import { useState, type FormEvent } from "react"
import { ChromeButton, MaterialCard, StateView } from "@/components/glass"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { ApiError, defaultClient as api } from "@/lib/api/client"
import type { Announcement, AnnouncementContent } from "@/lib/api/schemas"
import { formatDay, formatTime } from "@/lib/format"

const queryKey = ["admin", "announcements"]
type Action = { kind: "publish" } | { kind: "edit" | "delete"; item: Announcement }

function AnnouncementDialog({ action, close }: { action: Action; close: () => void }) {
  const client = useQueryClient()
  const item = action.kind === "publish" ? undefined : action.item
  const deleting = action.kind === "delete"
  const heading = deleting ? "删除公告" : item ? "编辑公告" : "发布公告"
  const [title, setTitle] = useState(item?.title ?? "")
  const [body, setBody] = useState(item?.body ?? "")
  const save = useMutation({
    mutationFn: (content: AnnouncementContent) => {
      if (action.kind === "publish") return api.publishAnnouncement(content)
      if (action.kind === "delete") return api.deleteAnnouncement(action.item)
      return api.editAnnouncement(action.item, content)
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey }),
        client.invalidateQueries({ queryKey: ["announcements"] }),
        client.invalidateQueries({ queryKey: ["admin", "audit"] }),
      ])
      close()
    },
    onError: error => {
      if (error instanceof ApiError && error.status === 409) void client.invalidateQueries({ queryKey })
    },
  })
  const status = save.error instanceof ApiError ? save.error.status : 0
  const stale = status === 409
  const disabled = save.isPending || stale || (!deleting && (!title.trim() || !body.trim()))

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!disabled) save.mutate({ title: title.trim(), body: body.trim() })
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) close() }}>
      <DialogContent showCloseButton={false} className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
        <DialogTitle>{heading}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {deleting ? `确定删除「${item?.title}」？删除后无法恢复。`
            : item ? "保存后会更新公开内容，已读用户不会再次收到提醒。" : "发布后所有访客都能看到这条公告。"}
        </DialogDescription>
        <form onSubmit={submit} className="grid min-w-0 gap-4 text-subhead">
          {!deleting && (
            <>
              <label className="grid min-w-0 gap-1.5">
                标题
                <Input required maxLength={100} value={title} disabled={save.isPending}
                  onChange={e => setTitle(e.target.value)} placeholder="公告标题，最多 100 字" />
              </label>
              <label className="grid min-w-0 gap-1.5">
                正文
                <textarea required maxLength={5000} value={body} disabled={save.isPending}
                  onChange={e => setBody(e.target.value)} rows={7} placeholder="支持换行，最多 5000 字"
                  className="w-full resize-y rounded-lg border border-input bg-transparent p-2.5 leading-relaxed focus-visible:outline-ring" />
              </label>
            </>
          )}
          {save.isError && (
            <p role="alert" className="text-footnote text-danger">
              {stale ? "公告已被修改或删除。请关闭窗口，核对最新内容后再操作。"
                : status === 401 || status === 403 ? "请使用超级管理员账号重新登录。"
                : status === 422 ? "请检查标题和正文的内容及长度。" : "操作失败，请检查网络后重试。"}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <ChromeButton onClick={close} disabled={save.isPending}>取消</ChromeButton>
            <ChromeButton type="submit" variant={deleting ? "filled" : "primary"}
              className={deleting ? "!text-danger" : undefined} disabled={disabled}>
              {save.isPending ? "提交中…" : deleting ? "确认删除" : item ? "保存修改" : "确认发布"}
            </ChromeButton>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function AnnouncementsPanel() {
  const [action, setAction] = useState<Action>()
  const list = useQuery({ queryKey, queryFn: ({ signal }) => api.adminAnnouncements(signal), staleTime: 0 })
  if (list.isPending) return <StateView state="loading" rows={3} />
  if (!list.data) return (
    <StateView state="error" title="公告加载失败" action={
      <ChromeButton onClick={() => void list.refetch()}>重试</ChromeButton>
    } />
  )
  return (
    <MaterialCard>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-body font-semibold">已发布公告</h2>
        <ChromeButton variant="primary" size="sm" icon={<Plus />} onClick={() => setAction({ kind: "publish" })}>
          发布公告
        </ChromeButton>
      </div>
      {list.isError && <p role="alert">列表更新失败。<ChromeButton onClick={() => void list.refetch()}>重试</ChromeButton></p>}
      {!list.data.length && <p className="py-4 text-subhead text-label-secondary">暂无公告</p>}
      <ul className="mt-3 divide-y divide-separator">
        {list.data.map(item => (
          <li key={item.id} className="flex flex-wrap items-start gap-2 py-3">
            <div className="min-w-0 flex-1 basis-64 wrap-anywhere">
              <h3 className="font-semibold">{item.title}</h3>
              <p className="mt-1 text-caption tabular-nums text-label-secondary">
                {formatDay(item.published_at_ms)} {formatTime(item.published_at_ms, false)} 发布
                {item.revision > 1 && " · 已编辑"}
              </p>
              <p className="mt-2 whitespace-pre-line text-subhead leading-relaxed">{item.body}</p>
            </div>
            <div className="ml-auto flex items-center gap-1">
              <ChromeButton size="sm" icon={<Pencil />} onClick={() => setAction({ kind: "edit", item })}>编辑</ChromeButton>
              <ChromeButton size="sm" icon={<Trash2 />} className="!text-danger" onClick={() => setAction({ kind: "delete", item })}>删除</ChromeButton>
            </div>
          </li>
        ))}
      </ul>
      {action && <AnnouncementDialog action={action} close={() => setAction(undefined)} />}
    </MaterialCard>
  )
}
