/**
 * 在线人数采样的文字摘要。图表只是这些数据的另一种画法：读屏软件、图表没加载出来、
 * 或者采样点太少画不了图的时候，靠这段文字也能知道当时的情况。
 */
import { formatArchiveDay, formatArchiveTime } from "@danmaku-kit/ui/display"
import type { OnlineSample } from "@/lib/api"
import { formatCount } from "@/lib/format"

export interface OnlineSummary {
  count: number
  peakOnline: number
  peakOnlineAtMs: number
  peakHighEnergy: number
  peakHighEnergyAtMs: number
  /** 每个采样点的高能用户数都等于在线人数（常见：两者取自同一份榜单）。 */
  highEnergyAlwaysEqualsOnline: boolean
  firstAtMs: number
  lastAtMs: number
}

/** 没有采样点时返回 null，由调用方给出说明而不是画一张空图。 */
export function summarizeOnline(samples: readonly OnlineSample[]): OnlineSummary | null {
  const first = samples[0]
  if (!first) return null

  const summary: OnlineSummary = {
    count: samples.length,
    peakOnline: first.online,
    peakOnlineAtMs: first.at_ms,
    peakHighEnergy: first.high_energy,
    peakHighEnergyAtMs: first.at_ms,
    highEnergyAlwaysEqualsOnline: true,
    firstAtMs: first.at_ms,
    lastAtMs: first.at_ms,
  }

  for (const sample of samples) {
    // 并列时保留最早出现的那个时刻，所以用严格大于
    if (sample.online > summary.peakOnline) {
      summary.peakOnline = sample.online
      summary.peakOnlineAtMs = sample.at_ms
    }
    if (sample.high_energy > summary.peakHighEnergy) {
      summary.peakHighEnergy = sample.high_energy
      summary.peakHighEnergyAtMs = sample.at_ms
    }
    if (sample.high_energy !== sample.online) summary.highEnergyAlwaysEqualsOnline = false
    summary.lastAtMs = Math.max(summary.lastAtMs, sample.at_ms)
  }

  return summary
}

function moment(ms: number, withDate: boolean): string {
  // 图上的刻度精确到分就够了，秒只会让摘要变长
  const time = formatArchiveTime(ms, false)
  return withDate ? `${formatArchiveDay(ms)} ${time}` : time
}

/** 图表的文字等价信息：峰值及出现时间、采样点数、覆盖的时间段。 */
export function describeOnline(summary: OnlineSummary): string {
  // 日期在页面头部已经有了；只有采样跨过北京时间零点时才需要在时刻前面带上日期
  const withDate = formatArchiveDay(summary.firstAtMs) !== formatArchiveDay(summary.lastAtMs)
  const peak = moment(summary.peakOnlineAtMs, withDate)

  if (summary.count === 1) {
    return `只记录到 1 个采样点：${peak} 在线 ${formatCount(summary.peakOnline)} 人。`
  }

  const highEnergy = summary.highEnergyAlwaysEqualsOnline
    ? "高能用户数与在线人数一致"
    : `高能用户峰值 ${formatCount(summary.peakHighEnergy)}（${moment(summary.peakHighEnergyAtMs, withDate)}）`
  const span = `${moment(summary.firstAtMs, withDate)} 至 ${moment(summary.lastAtMs, withDate)}`

  return `峰值在线 ${formatCount(summary.peakOnline)}，出现在 ${peak}；${highEnergy}。共 ${summary.count} 个采样点，${span}。`
}
