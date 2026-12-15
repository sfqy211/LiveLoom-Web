import type { Overview } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { cn } from "@/lib/utils"
import { MessageSquareText, Radio, Users, Zap, type LucideIcon } from "lucide-react"

/** 一个统计格：主数字 + 单位，和参考图里「1.42 亿条」同一形态。 */
function BigNumber({ value, unit }: { value: string; unit?: string }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-1">
      <span className="text-title-3 font-semibold tabular-nums text-label sm:text-title-2">
        {value}
      </span>
      {unit ? <span className="text-footnote text-label-secondary">{unit}</span> : null}
    </p>
  )
}

/** 右上角的类别图标。装饰性质，不承载数值。 */
function CornerIcon({ Icon }: { Icon: LucideIcon }) {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-md bg-fill/70 text-label-tertiary">
      <Icon className="size-4" aria-hidden="true" />
    </span>
  )
}

export interface StatCardsProps {
  overview: Overview | undefined
  className?: string
}

/**
 * 首页顶部四格统计。
 *
 * 四个数字口径各不相同，都来自归档本身：
 * - 收录主播数：按 UID 去重；
 * - 收录弹幕：只数 `danmaku` 事件，不含进场/礼物；
 * - 采集用量：暂无数据源，先显式留空（写「—」而不是 0）；
 * - 当前在播：仍在录制中的场次数。
 *
 * 不做任何解读性说明（没有「较昨日增长」这类句子），只给数字和口径。
 */
export function StatCards({ overview, className }: StatCardsProps) {
  const totals = overview?.totals

  const cards: Array<{
    label: string
    value: string
    unit?: string
    detail: string
    icon: LucideIcon
    live?: boolean
  }> = [
    {
      label: "收录主播",
      value: totals ? formatCount(totals.streamers) : "—",
      unit: "位",
      detail: "按 UID 去重",
      icon: Users,
    },
    {
      label: "收录弹幕",
      value: totals ? formatCount(totals.chats) : "—",
      unit: "条",
      detail: "仅弹幕，不含进场与礼物",
      icon: MessageSquareText,
    },
    {
      label: "采集用量",
      value: "—",
      unit: "token",
      // 没有数据源就明说，不填 0 假装是实测值
      detail: "暂未接入计量",
      icon: Zap,
    },
    {
      label: "当前在播",
      value: totals ? formatCount(totals.live_sessions) : "—",
      unit: "场",
      detail: totals ? `${formatCount(totals.live_streamers)} 位主播` : "正在统计",
      icon: Radio,
      live: Boolean(totals?.live_sessions),
    },
  ]

  return (
    <div
      className={cn(
        "grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4",
        className,
      )}
    >
      {cards.map((card) => (
        <div
          key={card.label}
          className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-1.5 text-footnote text-label-secondary">
              {card.live ? (
                <span className="relative flex size-1.5 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-success" />
                </span>
              ) : null}
              {card.label}
            </p>
            <CornerIcon Icon={card.icon} />
          </div>
          <BigNumber value={card.value} unit={card.unit} />
          <p className="text-caption text-label-tertiary">{card.detail}</p>
        </div>
      ))}
    </div>
  )
}
