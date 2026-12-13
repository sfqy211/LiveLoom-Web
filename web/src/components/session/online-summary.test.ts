import { describe, expect, it } from "vitest"
import { beijingMs } from "@/test/fixtures/api-sessions"
import { describeOnline, summarizeOnline } from "./online-summary"

const at = (time: string) => beijingMs("2026-12-13", time)

describe("summarizeOnline", () => {
  it("没有采样点时返回 null", () => {
    expect(summarizeOnline([])).toBeNull()
  })

  it("取峰值及最早出现的时刻，并列时保留最早的那个", () => {
    const summary = summarizeOnline([
      { at_ms: at("19:10:00"), online: 3200, high_energy: 3100 },
      { at_ms: at("19:20:00"), online: 4800, high_energy: 4600 },
      { at_ms: at("19:30:00"), online: 4800, high_energy: 4700 },
      { at_ms: at("19:40:00"), online: 4100, high_energy: 3900 },
    ])
    expect(summary).toMatchObject({
      count: 4,
      peakOnline: 4800,
      peakOnlineAtMs: at("19:20:00"),
      peakHighEnergy: 4700,
      peakHighEnergyAtMs: at("19:30:00"),
      highEnergyAlwaysEqualsOnline: false,
      firstAtMs: at("19:10:00"),
      lastAtMs: at("19:40:00"),
    })
  })

  it("高能用户数恒等于在线人数时标出来", () => {
    const summary = summarizeOnline([
      { at_ms: at("19:10:00"), online: 9407, high_energy: 9407 },
      { at_ms: at("19:20:00"), online: 9423, high_energy: 9423 },
    ])
    expect(summary?.highEnergyAlwaysEqualsOnline).toBe(true)
  })
})

describe("describeOnline", () => {
  it("单个采样点只报那一刻", () => {
    const summary = summarizeOnline([{ at_ms: at("19:10:00"), online: 3200, high_energy: 3100 }])!
    expect(describeOnline(summary)).toBe("只记录到 1 个采样点：19:10 在线 3,200 人。")
  })

  it("多个采样点给出峰值、出现时间、采样点数和覆盖时段", () => {
    const summary = summarizeOnline([
      { at_ms: at("19:10:00"), online: 3200, high_energy: 3100 },
      { at_ms: at("19:20:00"), online: 4800, high_energy: 4600 },
      { at_ms: at("19:30:00"), online: 4100, high_energy: 3900 },
    ])!
    expect(describeOnline(summary)).toBe(
      "峰值在线 4,800，出现在 19:20；高能用户峰值 4,600（19:20）。共 3 个采样点，19:10 至 19:30。",
    )
  })

  it("高能用户数与在线人数一致时不重复报第二个峰值", () => {
    const summary = summarizeOnline([
      { at_ms: at("19:10:00"), online: 9407, high_energy: 9407 },
      { at_ms: at("19:20:00"), online: 9423, high_energy: 9423 },
    ])!
    expect(describeOnline(summary)).toContain("高能用户数与在线人数一致")
  })

  it("采样跨过北京时间零点时带上日期", () => {
    const summary = summarizeOnline([
      { at_ms: beijingMs("2026-12-13", "23:50:00"), online: 100, high_energy: 90 },
      { at_ms: beijingMs("2026-12-14", "00:10:00"), online: 120, high_energy: 100 },
    ])!
    expect(describeOnline(summary)).toBe(
      "峰值在线 120，出现在 2026-12-14 00:10；高能用户峰值 100（2026-12-14 00:10）。共 2 个采样点，2026-12-13 23:50 至 2026-12-14 00:10。",
    )
  })
})
