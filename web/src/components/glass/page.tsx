import type { HTMLAttributes, ReactNode } from "react"
import { cn } from "@/lib/utils"

type CardTag = "div" | "section" | "article" | "aside"

export interface MaterialCardProps extends HTMLAttributes<HTMLElement> {
  as?: CardTag
  /** 更实的一档材质，用于浮在内容之上的卡片（弹层、悬浮面板）。 */
  raised?: boolean
}

/** 内容层卡片：磨砂材质，不折射、不模糊背景，长列表和正文放在上面都清楚。 */
export function MaterialCard({
  as: Tag = "section",
  raised = false,
  className,
  ...props
}: MaterialCardProps) {
  return (
    <Tag
      data-slot="material-card"
      className={cn(
        "material rounded-3xl p-5 sm:p-6",
        raised && "material-raised",
        className,
      )}
      {...props}
    />
  )
}

export interface PageContainerProps {
  children: ReactNode
  className?: string
}

/** 页面内容的宽度与留白，和顶栏同宽对齐。 */
export function PageContainer({ children, className }: PageContainerProps) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-5xl px-4 pb-24 pt-6 sm:px-6 sm:pt-10",
        className,
      )}
    >
      {children}
    </div>
  )
}

export interface PageHeaderProps {
  /** 标题上方的一行小字：主播名、栏目名。 */
  eyebrow?: ReactNode
  title: ReactNode
  description?: ReactNode
  /** 标题右侧的操作。 */
  actions?: ReactNode
  className?: string
}

/** 页面开头的大标题区。一页只用一次，title 就是这一页的 h1。 */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        "mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4 sm:mb-8",
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-72">
        {eyebrow ? <p className="eyebrow mb-2">{eyebrow}</p> : null}
        <h1 className="break-words text-title-2 sm:text-large-title">{title}</h1>
        {description ? (
          <p className="mt-2 max-w-prose text-subhead text-label-secondary">
            {description}
          </p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  )
}
