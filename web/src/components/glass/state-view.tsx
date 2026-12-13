import { Inbox, TriangleAlert } from "lucide-react"
import type { ReactNode } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"

export type ViewState = "loading" | "empty" | "error"

export interface StateViewProps {
  state: ViewState
  /** 空态和错误态的标题。 */
  title?: string
  /** 说清楚发生了什么、为什么、能做什么。 */
  description?: ReactNode
  /** 能做的事：重试、清除筛选、回到归档。 */
  action?: ReactNode
  /** 加载态骨架的行数，和真实内容相近才不跳版。 */
  rows?: number
  /** 标题的层级，要接在所在位置的标题之后，不能跳级。整页只有它时用 1。 */
  headingLevel?: 1 | 2 | 3
  className?: string
}

const ROW_WIDTHS = ["w-2/3", "w-5/6", "w-1/2"]

/**
 * 取数区域的占位状态：加载（骨架）、空、错误。和正常内容用同一张材质卡片，
 * 所以状态切换时版面不跳。正常状态由调用方自己渲染。
 */
export function StateView({
  state,
  title,
  description,
  action,
  rows = 5,
  headingLevel = 2,
  className,
}: StateViewProps) {
  if (state === "loading") {
    return (
      <div
        role="status"
        aria-label="正在加载"
        className={cn("material rounded-3xl p-5 sm:p-6", className)}
      >
        <span className="sr-only">正在加载</span>
        <div className="flex flex-col gap-4" aria-hidden="true">
          {Array.from({ length: rows }, (_, index) => (
            <Skeleton
              key={index}
              className={cn("h-4 rounded-full", ROW_WIDTHS[index % ROW_WIDTHS.length])}
            />
          ))}
        </div>
      </div>
    )
  }

  const Heading = headingLevel === 1 ? "h1" : headingLevel === 3 ? "h3" : "h2"
  const Icon = state === "error" ? TriangleAlert : Inbox

  return (
    <div
      role={state === "error" ? "alert" : "status"}
      className={cn("material rounded-3xl px-6 py-12 sm:py-16", className)}
    >
      <div className="mx-auto flex max-w-md flex-col items-center gap-2 text-center">
        <Heading className="flex items-center gap-2 text-body font-semibold text-label">
          <Icon className="size-5 shrink-0 text-label-secondary" aria-hidden="true" />
          {title}
        </Heading>
        {description ? (
          <p className="text-subhead text-label-secondary">{description}</p>
        ) : null}
        {action ? (
          <div className="mt-3 flex flex-wrap justify-center gap-2">{action}</div>
        ) : null}
      </div>
    </div>
  )
}
