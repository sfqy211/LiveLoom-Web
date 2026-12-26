/**
 * 演唱片段的文案：一段演唱该叫什么名字、演唱类型的中文、「待确认」的判定。
 * 纯函数，不碰 DOM 和 React；场次页、歌单页、日程页共用同一套口径。
 */
import type { Identification, IdentificationStatus } from "@/lib/api/schemas"

/** 演唱类型的中文。后端还可能给出 unknown 或别的值，没有对应条目时就不显示类型。 */
export const PERFORMANCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  live_cover: "翻唱",
  original_playback: "原唱播放",
  sing_along: "跟唱",
  live_original: "主播原创",
  instrumental: "伴奏",
}

/** 「定歌名」的可信状态文案。每种状态都有文字，不只靠颜色区分。 */
export const IDENTIFICATION_STATUS_LABELS: Record<IdentificationStatus, string> = {
  pending: "识别中",
  auto: "自动识别",
  confirmed: "已确认",
  review: "待确认",
  none: "未识别",
  rejected: "已驳回",
}

/** 各页面里的「一段演唱」：场次详情、日程清单、复核卡片都满足这个形状。 */
export interface SongLike {
  /** 录制端按报幕或字幕猜的歌名。 */
  title_guess?: string | null
  performance_type?: string | null
  /** 录制端标的「需要人工复核」。 */
  needs_review: boolean
  /** 「定歌名」的结果；老数据没有。 */
  identification?: Identification
  /** 主播报幕时说的歌名。 */
  announced_title?: string | null
}

/** 有识别出的歌名：自动识别、人工确认、待确认的候选都算；其余状态和坏数据一律当作没有。 */
export function identifiedTitle(song: SongLike): string | undefined {
  return song.identification?.title || undefined
}

/** 歌手只在有识别歌名时才有意义。 */
export function identifiedArtist(song: SongLike): string | undefined {
  if (!identifiedTitle(song)) return undefined
  return song.identification?.artist || undefined
}

/**
 * 这段演唱要不要标「待确认」。
 * 有识别歌名时以识别状态为准（人工确认过的歌不该再被录制端的旧标记拖回来），
 * 没有识别歌名时沿用录制端的 `needs_review`。
 */
export function songNeedsReview(song: SongLike): boolean {
  if (identifiedTitle(song)) return song.identification?.status === "review"
  return song.needs_review
}

/** 没有识别歌名也没有猜测时，报幕里说的歌名。 */
export function announcedName(song: SongLike): string | undefined {
  const announced = song.announced_title?.trim()
  return announced ? `报幕：《${announced}》` : undefined
}

export interface SongLabel {
  /** 歌名：识别结果 → 录制端的猜测 → 报幕 → 「演唱片段」。 */
  title: string
  artist?: string
  /** 演唱类型的中文；不认识的类型为空。 */
  type?: string
  review: boolean
}

/** 歌名：识别结果 → 录制端的猜测 → 报幕 → 「演唱片段」。热度条上的演唱区间只用它。 */
export function songTitle(song: SongLike): string {
  return identifiedTitle(song) || song.title_guess || announcedName(song) || "演唱片段"
}

/** 把一段演唱拆成可以分别着色的几段文字。 */
export function describeSong(song: SongLike): SongLabel {
  return {
    title: songTitle(song),
    artist: identifiedArtist(song),
    type: PERFORMANCE_TYPE_LABELS[song.performance_type ?? ""],
    review: songNeedsReview(song),
  }
}

/** 一行写完的歌名：歌名 · 歌手 · 翻唱 · 待确认。用在提示、可访问名称这类只能是字符串的地方。 */
export function songName(song: SongLike): string {
  const label = describeSong(song)
  return [label.title, label.artist, label.type, label.review ? "待确认" : ""].filter(Boolean).join(" · ")
}
