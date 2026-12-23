import { useQuery } from "@tanstack/react-query"
import { Bell, X } from "lucide-react"
import { Popover } from "radix-ui"
import { useEffect, useState } from "react"
import { defaultClient } from "@/lib/api/client"
import { formatDay } from "@/lib/format"
import { ChromeButton } from "./chrome-button"

const READ_KEY = "liveloom:read-announcements"

function readIds(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(READ_KEY) ?? "[]")
    return Array.isArray(ids) ? ids.filter(id => typeof id === "string") : []
  } catch {
    return []
  }
}

export function Announcements() {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(readIds)
  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ["announcements"],
    queryFn: ({ signal }) => defaultClient.announcements(signal),
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  })
  const unread = !open && data?.some(item => !seen.includes(item.id))

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === READ_KEY || event.key === null) setSeen(readIds())
    }
    window.addEventListener("storage", sync)
    return () => window.removeEventListener("storage", sync)
  }, [])

  // 面板先打开、内容稍后才到达时，也只把实际展示的公告记为已读。
  useEffect(() => {
    if (!open || !data?.length) return
    try {
      localStorage.setItem(READ_KEY, JSON.stringify(data.map(item => item.id)))
    } catch { /* 存储不可用时仍保留当前页面的已读状态。 */ }
  }, [open, data])

  return (
    <Popover.Root open={open} onOpenChange={next => {
      if (!next && data?.length) setSeen(data.map(item => item.id))
      setOpen(next)
      if (next && !isPending) void refetch()
    }}>
      <div className="relative shrink-0">
        <Popover.Trigger asChild>
          <ChromeButton
            size="sm"
            variant="glass"
            aria-label="公告"
            aria-description={unread ? "有未读公告" : undefined}
            title={unread ? "有未读公告" : "公告"}
            icon={<Bell aria-hidden="true" />}
          />
        </Popover.Trigger>
        {unread && <span aria-hidden="true" className="pointer-events-none absolute right-0.5 top-0.5 size-2 rounded-full bg-danger ring-2 ring-card" />}
      </div>
      <Popover.Portal>
        <Popover.Content
          aria-label="站点公告"
          align="end"
          sideOffset={10}
          collisionPadding={12}
          className="material material-raised z-50 backdrop-blur-xl flex max-h-[min(70svh,var(--radix-popover-content-available-height))] w-[min(23rem,calc(100vw-24px))] flex-col rounded-2xl shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-separator pl-4 pr-1.5">
            <h2 className="text-subhead font-semibold text-label">站点公告</h2>
            <Popover.Close asChild>
              <ChromeButton variant="bare" icon={<X aria-hidden="true" />} aria-label="关闭公告" />
            </Popover.Close>
          </div>
          <div className="overflow-y-auto overscroll-contain px-4 text-subhead text-label-secondary">
            {isPending && <p role="status" className="py-4">正在加载公告…</p>}
            {isError && (
              <div role="alert" className="flex items-center justify-between py-2">
                公告更新失败
                <ChromeButton size="sm" onClick={() => void refetch()}>重试</ChromeButton>
              </div>
            )}
            {data?.length === 0 && <p className="py-4">暂无公告</p>}
            {data?.map(item => (
              <article key={item.id} className="border-b border-separator py-4 wrap-anywhere last:border-0">
                <time dateTime={formatDay(item.published_at_ms)} className="text-caption tabular-nums">{formatDay(item.published_at_ms)}</time>
                <h3 className="mt-1 font-semibold text-label">{item.title}</h3>
                <p className="mt-1.5 whitespace-pre-line leading-relaxed">{item.body}</p>
              </article>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
