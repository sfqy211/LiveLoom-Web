import { MaterialCard, Stat, StatGroup } from "@/components/glass"
import type { SessionDetail } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { hasInteractionStats } from "./session-format"
import { useId, type ReactElement } from "react"

/** 没有值时显示的占位符。后端还没统计到（常见于进行中的场次）时 watched / likes 是 null。 */
export const MISSING_VALUE = "—"

function interactionStats(session: SessionDetail, filtered: boolean) {
  const points = session.heat ?? []
  let chats = 0
  let entries = 0
  let likes = 0
  let spend = 0
  for (const point of points) {
    chats += point.chats ?? 0
    entries += point.entries ?? 0
    likes += point.likes ?? 0
    spend += point.spend_milli_yuan ?? 0
  }
  // 累计点赞是平台快照，筛选范围只能汇总逐条点赞事件。
  const cumulative = filtered ? null : session.likes
  const amount = (spend / 1000).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 3 })
  const items = [
    { label: "消费", value: "¥" + amount, title: "付费礼物、上舰和醒目留言的归档金额合计" },
    { label: "进场", value: entries.toLocaleString("zh-CN"), title: "进场事件次数" },
    { label: cumulative != null ? "累计点赞" : "记录点赞", value: (cumulative ?? likes).toLocaleString("zh-CN"),
      title: cumulative != null ? "直播间累计点赞数" : "已采集的逐条点赞次数之和" },
    { label: "弹幕", value: chats.toLocaleString("zh-CN"), title: "普通弹幕条数" },
  ]
  return { items, entries }
}

export function FilteredStats({ session }: { session: SessionDetail }) {
  if (!hasInteractionStats(session)) return null
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 border-y border-separator py-2 text-footnote text-label-secondary">
      <span className="font-medium">筛选统计</span>
      <dl aria-label="筛选结果统计" className="grid w-full grid-cols-2 gap-x-3 gap-y-1 sm:flex sm:w-auto sm:flex-wrap sm:gap-x-5">
        {interactionStats(session, true).items.map(item => (
          <div key={item.label} className="flex items-baseline gap-1.5" title={item.title}>
            <dt>{item.label}</dt>
            <dd className="font-semibold tabular-nums text-label">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

export function SessionStats({ session, embedded = false }: { session: SessionDetail; embedded?: boolean }): ReactElement {
  const headingId = useId()
  const totals = hasInteractionStats(session) ? interactionStats(session, false) : null
  const { event_counts } = session

  const Section = embedded ? "section" : MaterialCard
  const grid = embedded
    ? "session-preview-stats"
    : totals ? "grid-cols-2 gap-y-3 sm:gap-x-8 [&_dd]:text-title-3" : undefined

  return (
    <Section aria-labelledby={headingId} className={embedded ? "min-w-0" : undefined}>
      <h2 id={headingId} className={embedded ? "sr-only" : "eyebrow mb-3"}>总数据</h2>
      <StatGroup className={grid}>
        <Stat label="事件" value={formatCount(session.event_count)} />
        <Stat label="观看" value={session.watched == null ? MISSING_VALUE : formatCount(session.watched)} />
        {totals ? (
          <>
            {totals.items.map(item => (
              <Stat key={item.label} label={item.label} value={<span title={item.title}>{item.value}</span>} />
            ))}
            <Stat label="礼物" value={formatCount(event_counts.gift)} />
            {event_counts.activity > totals.entries && (
              <Stat label="其他动态" value={formatCount(event_counts.activity - totals.entries)} />
            )}
          </>
        ) : embedded ? (
          <>
            <Stat label="点赞" value={session.likes == null ? MISSING_VALUE : formatCount(session.likes)} />
            <Stat label="弹幕" value={formatCount(event_counts.chat)} />
            <Stat label="礼物" value={formatCount(event_counts.gift)} />
            <Stat label="动态" value={formatCount(event_counts.activity)} />
          </>
        ) : (
          <>
            <Stat label="点赞" value={session.likes == null ? MISSING_VALUE : formatCount(session.likes)} />
            <dd className="col-span-full text-caption tabular-nums text-label-tertiary sm:w-full">
              弹幕 {formatCount(event_counts.chat)} · 礼物 {formatCount(event_counts.gift)} · 动态 {formatCount(event_counts.activity)}
            </dd>
          </>
        )}
      </StatGroup>
    </Section>
  )
}
