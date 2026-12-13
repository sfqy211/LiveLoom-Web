import { MaterialCard, Stat, StatGroup } from "@/components/glass"
import type { SessionDetail } from "@/lib/api"
import { formatCount } from "@/lib/format"
import { useId, type ReactElement } from "react"

/** 没有值时显示的占位符。后端还没统计到（常见于进行中的场次）时 watched / likes 是 null。 */
export const MISSING_VALUE = "—"

/**
 * 数据条：事件数（带三个栏目的分项）、观看、点赞。数字直接显示具体值，缺的就是「—」，不估算。
 */
export function SessionStats({ session }: { session: SessionDetail }): ReactElement {
  const headingId = useId()
  const { event_counts } = session

  return (
    <MaterialCard aria-labelledby={headingId}>
      <h2 id={headingId} className="eyebrow mb-4">
        数据
      </h2>
      <StatGroup>
        <Stat label="事件" value={formatCount(session.event_count)} />
        <Stat label="观看" value={session.watched == null ? MISSING_VALUE : formatCount(session.watched)} />
        <Stat label="点赞" value={session.likes == null ? MISSING_VALUE : formatCount(session.likes)} />
        {/* 分项说明横跨整行：窄屏三列里一行放不下，放进去会折成三行；宽屏跟在数字下面 */}
        <dd className="col-span-full mt-1 text-caption tabular-nums text-label-tertiary sm:order-last sm:mt-0 sm:w-full sm:basis-full">
          弹幕 {formatCount(event_counts.chat)} · 礼物 {formatCount(event_counts.gift)} · 动态{" "}
          {formatCount(event_counts.activity)}
        </dd>
      </StatGroup>
    </MaterialCard>
  )
}
