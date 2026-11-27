/** Video recommendations (FR-ORA-40..44): validation and parsing of the model's picks. Pure. */
import { asNumber, asString, extractJson, isObject } from './json'
import type { VideoFeedback } from './types'

export const VIDEO_FEEDBACK: readonly VideoFeedback[] = ['watched', 'too-easy', 'too-hard', 'not-useful']

/** An https URL as given (trimmed), or null: no other scheme, no credentials, a dotted host, no spaces or control characters. */
export function validateVideoUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const text = input.trim()
  if (text === '' || text.length > 500) return null
  if ([...text].some((c) => c.charCodeAt(0) < 32)) return null
  // Host labels (no user info: `@` cannot appear before the first slash), optional port, then path, query or fragment.
  return /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d{1,5})?(?:[/?#]\S*)?$/i.test(text) ? text : null
}

export interface VideoDraft {
  title: string
  channel: string
  url: string
  lengthMin?: number
  why: string
}

/** `{"videos":[{"title","channel","url","lengthMin"?,"why"}]}` -> valid drafts, at most `max`, no duplicate URLs. */
export function parseVideoPicks(output: string | undefined, max: number, exclude: ReadonlySet<string> = new Set()): VideoDraft[] {
  const json = extractJson(output)
  const list = Array.isArray(json) ? json : isObject(json) && Array.isArray(json['videos']) ? json['videos'] : []
  const out: VideoDraft[] = []
  const seen = new Set(exclude)
  for (const item of list as unknown[]) {
    if (out.length >= max) break
    if (!isObject(item)) continue
    const url = validateVideoUrl(item['url'])
    const title = asString(item['title'], 160)
    const channel = asString(item['channel'], 80)
    const why = asString(item['why'], 200)
    if (url === null || title === undefined || channel === undefined || why === undefined || seen.has(url)) continue
    seen.add(url)
    const length = asNumber(item['lengthMin'])
    out.push({ title, channel, url, why, ...(length !== undefined && length > 0 && length < 600 ? { lengthMin: Math.round(length) } : {}) })
  }
  return out
}

export interface VideoRow {
  id: string
  week: string
  feedback?: VideoFeedback
}

/** Unwatched videos of earlier weeks carry over (FR-ORA-42); a video with any feedback is done with. */
export function carriesOver(video: VideoRow, currentWeek: string): boolean {
  return video.week < currentWeek && video.feedback === undefined
}

/** Videos to show for the current week: this week's picks plus earlier ones still without feedback, newest first. */
export function weeklyList<T extends VideoRow>(videos: readonly T[], currentWeek: string): T[] {
  return videos
    .filter((v) => v.week === currentWeek || carriesOver(v, currentWeek))
    .sort((a, b) => b.week.localeCompare(a.week) || a.id.localeCompare(b.id))
}

/** One line per feedback so the next picks learn from it; titles only. */
export function feedbackLines(videos: readonly { title: string; channel: string; feedback?: VideoFeedback }[]): string[] {
  const label: Record<VideoFeedback, string> = { watched: 'watched', 'too-easy': 'too easy', 'too-hard': 'too hard', 'not-useful': 'not useful' }
  return videos
    .filter((v) => v.feedback !== undefined)
    .slice(-20)
    .map((v) => `${v.title} (${v.channel}): ${label[v.feedback!]}`)
}
