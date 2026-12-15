import type { StreamerDay } from "@/lib/api"
import { formatDayLabel } from "@/lib/format"
import { cn } from "@/lib/utils"
import { useId, useState, type ReactElement } from "react"
import { buildHeatmap, describeActivity, describeDay, type HeatCell } from "./heatmap"

/** 亮度档位对应的填充。0 档是「没直播」，用最淡的一层底色。 */
const LEVEL_CLASS: readonly string[] = [
  "bg-fill",
  "bg-chart-1/25",
  "bg-chart-1/45",
  "bg-chart-1/70",
  "bg-chart-1",
]

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"]

export interface ActivityHeatmapProps {
  startDay: string
  endDay: string
  days: number
  activity: StreamerDay[]
}

/**
 * 「他什么时候直播过」的点阵，照 GitHub 贡献图的排法：一列一周、一行一天，
 * 当天开了几场决定这一格的亮度。
 *
 * 只在宽屏显示（`hidden lg:block`）：一年 53 列至少要 700px 才排得开，
 * 手机上这个信息用「按时间段筛选的场次列表」代替，那才是移动端真正要用的东西。
 *
 * 鼠标停在某一格上时给出那一天的详情；键盘用户可以用 Tab 逐格走，
 * 每一格的说明都写在 aria-label 里，不依赖悬停。
 */
export function ActivityHeatmap({
  startDay,
  endDay,
  days,
  activity,
}: ActivityHeatmapProps): ReactElement {
  const headingId = useId()
  const { weeks, monthLabels } = buildHeatmap(startDay, endDay, activity)
  const [hovered, setHovered] = useState<HeatCell | null>(null)

  return (
    <section aria-labelledby={headingId} className="hidden lg:block">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="text-title-3 text-label">
          直播活跃度
        </h2>
        <p className="text-footnote tabular-nums text-label-tertiary">
          {weekdayLabel(startDay)} 至 {weekdayLabel(endDay)} · 最近 {days} 天
        </p>
      </div>
      <p className="mt-1 text-footnote text-label-secondary">{describeActivity(activity, days)}</p>

      <div className="mt-4 flex gap-2">
        {/* 左侧星期标签：只标一、三、五，和 GitHub 一样只标能区分的几行 */}
        <div className="flex flex-col gap-[3px] pt-5 text-caption text-label-tertiary">
          {WEEKDAYS.map((label, index) => (
            <span key={label} className="flex h-2.5 items-center leading-none">
              {index % 2 === 0 ? label : "\u00a0"}
            </span>
          ))}
        </div>

        <div className="min-w-0">
          {/* 月份标签按列定位，和下面的格子列宽对齐（格子 10px + 间距 3px） */}
          <div className="relative mb-1 h-4">
            {monthLabels.map(({ week, label }) => (
              <span
                key={`${week}-${label}`}
                className="absolute top-0 text-caption text-label-tertiary"
                style={{ left: week * 13 }}
              >
                {label}
              </span>
            ))}
          </div>

          <div
            className="flex gap-[3px]"
            onMouseLeave={() => setHovered(null)}
            role="group"
            aria-label={`最近 ${days} 天的直播活跃度，每天一格`}
          >
            {weeks.map((week, weekIndex) => (
              <div key={weekIndex} className="flex flex-col gap-[3px]">
                {week.map((cell, dayIndexInWeek) => {
                  if (!cell.day) {
                    // 首尾补白：占位，不参与交互
                    return <span key={`pad-${dayIndexInWeek}`} className="size-2.5" aria-hidden="true" />
                  }
                  return (
                    <button
                      key={cell.day}
                      type="button"
                      aria-label={describeDay(cell)}
                      title={describeDay(cell)}
                      onMouseEnter={() => setHovered(cell)}
                      onFocus={() => setHovered(cell)}
                      onBlur={() => setHovered(null)}
                      className={cn(
                        "size-2.5 rounded-[2px] transition-[outline] duration-100",
                        "hover:outline hover:outline-1 hover:outline-offset-1 hover:outline-label",
                        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                        LEVEL_CLASS[cell.level],
                      )}
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* 悬停提示固定占一行高度：出现/消失时下面的内容不跳 */}
        <p className="min-h-5 text-footnote tabular-nums text-label-secondary" aria-live="polite">
          {hovered ? describeDay(hovered) : "把鼠标停在格子上，可以看那一天的记录。"}
        </p>
        <div className="flex items-center gap-1.5 text-caption text-label-tertiary">
          <span>少</span>
          {LEVEL_CLASS.map((className, level) => (
            <span
              key={level}
              aria-hidden="true"
              className={cn("size-2.5 rounded-[2px]", className)}
            />
          ))}
          <span>多</span>
        </div>
      </div>
    </section>
  )
}

function weekdayLabel(day: string): string {
  return formatDayLabel(day)
}
