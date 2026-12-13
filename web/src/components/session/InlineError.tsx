import { ChromeButton } from "@/components/glass"
import { TriangleAlert } from "lucide-react"
import type { ReactElement, ReactNode } from "react"

export interface InlineErrorProps {
  /** 说清楚哪一块没加载出来。 */
  message: ReactNode
  onRetry: () => void
}

/**
 * 卡片内部的失败提示，配一个重试。用在次要数据上：整页的失败走 StateView，
 * 在线人数、分区变更这类附属内容失败时不值得把整页换成错误页。
 */
export function InlineError({ message, onRetry }: InlineErrorProps): ReactElement {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2 text-subhead text-label">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-danger" />
        <span>{message}</span>
      </p>
      <ChromeButton onClick={onRetry}>重试</ChromeButton>
    </div>
  )
}
