import type { DanmakuMessage } from "@danmaku-kit/ui/types"
import type { Analyses, SessionDetail, Subtitles } from "@/lib/api/schemas"

export type Song = NonNullable<SessionDetail["songs"]>[number]
export type Caption = Subtitles["segments"][number]
export type Report = Analyses["reports"][number]

export interface ReadingBlock {
  time: number
  events: DanmakuMessage[]
  captions: Caption[]
  reports: Report[]
  song?: Song
  header?: boolean
}

// Split on song and subtitle boundaries. A message on a boundary belongs to the next block.
export function readingBlocks(from: number, to: number, events: DanmakuMessage[], captions: Caption[],
  reports: Report[], songs: Song[], folded: Set<number>): ReadingBlock[] {
  if (to <= from) return []
  const cuts = new Set([from, to])
  function cut(t: number) {
    if (t > from && t < to) cuts.add(t)
  }
  for (const s of [...songs, ...captions]) {
    cut(s.start_ms)
    cut(s.end_ms)
  }
  for (const r of reports) {
    cut(r.window_start_ms)
    cut(r.window_end_ms)
  }
  for (const e of events) cut(Math.floor(e.timestamp / 5) * 5000)
  const times = Array.from(cuts).sort((a, b) => a - b)
  const result: ReadingBlock[] = []
  const seen = new Set<Caption | Report>()
  let message = 0, caption = 0, report = 0
  let previous: Song | undefined
  for (let i = 0; i < times.length - 1; i++) {
    const time = times[i], end = times[i + 1]
    const song = songs.find(s => s.start_ms <= time && time < s.end_ms)
    const header = Boolean(song && previous !== song)
    previous = song
    const block: ReadingBlock = { time, song, header, events: [], captions: [], reports: [] }
    while (message < events.length && events[message].timestamp * 1000 < end) {
      const e = events[message++]
      if (e.timestamp * 1000 >= time) block.events.push(e)
    }
    if (song && folded.has(song.start_ms)) {
      if (header) result.push({ ...block, events: [] })
      continue
    }
    // An interval starting inside a collapsed song may continue after it.
    while (caption < captions.length && captions[caption].end_ms <= time) caption++
    for (let j = caption; j < captions.length && captions[j].start_ms < end; j++) {
      const s = captions[j]
      if (s.end_ms > time && !seen.has(s)) {
        block.captions.push(s)
        seen.add(s)
      }
    }
    while (report < reports.length && reports[report].window_end_ms <= time) report++
    for (let j = report; j < reports.length && reports[j].window_start_ms < end; j++) {
      const r = reports[j]
      if (r.window_end_ms > time && !seen.has(r)) {
        block.reports.push(r)
        seen.add(r)
      }
    }
    if (header || block.events.length || block.captions.length || block.reports.length) result.push(block)
  }
  return result
}
