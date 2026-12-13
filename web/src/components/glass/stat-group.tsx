import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export interface StatGroupProps {
  children: ReactNode
  className?: string
}

/**
 * 一组并列的数字（事件、观看、点赞）。
 * 窄屏用三列等宽网格：数字都短，三项并排比让最后一项掉到下一行更好读；
 * 宽屏回到自动列宽，数字大小不一也不会被撑出空格子。
 */
export function StatGroup({ children, className }: StatGroupProps) {
  return (
    <dl
      className={cn(
        "grid grid-cols-3 gap-x-4 gap-y-5 sm:flex sm:flex-wrap sm:gap-x-10",
        className,
      )}
    >
      {children}
    </dl>
  )
}

export interface StatProps {
  /** 数字的含义，写在数字下方。 */
  label: string
  value: ReactNode
  /** 数字下方的补充说明，比如分项数量。 */
  hint?: ReactNode
  className?: string
}

export function Stat({ label, value, hint, className }: StatProps) {
  return (
    <div className={cn("min-w-0", className)}>
      {/* 窄屏三列并排，大字号会折行；跟随断点缩一档 */}
      <dd className="text-title-3 font-semibold tabular-nums text-label sm:text-title-2">
        {value}
      </dd>
      <dt className="mt-0.5 text-footnote text-label-secondary">{label}</dt>
      {hint ? (
        <dd className="mt-0.5 text-caption tabular-nums text-label-tertiary">
          {hint}
        </dd>
      ) : null}
    </div>
  )
}
