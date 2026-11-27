import { useState } from 'react'
import type { VideoFeedback, VideoView } from '../../shared/plans'
import { Button, EmptyState, ErrorState, Skeleton } from '../ui'
import { messageOf, useVideos } from './hooks'
import { FEEDBACK_LABEL, FEEDBACK_ORDER, hostOf, lengthLabel } from './model'
import './plans.css'

export interface VideoListProps {
  /** One goal, or every learning goal when omitted (Home). */
  goalId?: string
  /** Offer "Pick this week's videos" (needs a goal). */
  canRefresh?: boolean
}

function VideoRow({ video, onFeedback, onOpen }: { video: VideoView; onFeedback: (f: VideoFeedback | null) => void; onOpen: () => void }) {
  return (
    <li className="pl-video" data-done={video.feedback === 'watched' || undefined}>
      <div className="pl-video-main">
        <button type="button" className="pl-video-link" onClick={onOpen}>
          {video.title}
        </button>
        <p className="pl-block-meta">
          {[video.channel, lengthLabel(video.lengthMin), hostOf(video.url)].filter(Boolean).join(', ')}
          {video.carriedOver ? ', from an earlier week' : ''}
        </p>
        <p className="pl-video-why">{video.why}</p>
      </div>
      <div className="pl-feedback" role="group" aria-label={`Feedback on ${video.title}`}>
        {FEEDBACK_ORDER.map((f) => (
          <button key={f} type="button" className="pl-chip" aria-pressed={video.feedback === f} onClick={() => onFeedback(video.feedback === f ? null : f)}>
            {FEEDBACK_LABEL[f]}
          </button>
        ))}
      </div>
    </li>
  )
}

/** This week's videos of a learning goal (FR-ORA-42): a list, not calendar blocks; unwatched ones carry over. Embed on Home too. */
export function VideoList({ goalId, canRefresh = false }: VideoListProps) {
  const load = useVideos(goalId)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function feedback(video: VideoView, value: VideoFeedback | null): Promise<void> {
    setNote(null)
    try {
      await window.aos.invoke('plans:video-feedback', { id: video.id, feedback: value })
      load.reload()
    } catch (e) {
      setNote(messageOf(e))
    }
  }

  async function open(video: VideoView): Promise<void> {
    try {
      await window.aos.invoke('plans:open-video', { id: video.id })
    } catch (e) {
      setNote(messageOf(e))
    }
  }

  async function refresh(): Promise<void> {
    if (goalId === undefined) return
    setBusy(true)
    setNote(null)
    try {
      const result = await window.aos.invoke('plans:videos-refresh', { goalId })
      setNote(result.message)
      load.reload()
    } catch (e) {
      setNote(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  if (load.state === 'loading') return <Skeleton height="6rem" />
  if (load.state === 'error' || !load.data) return <ErrorState title="The videos did not load." detail={load.error} onRetry={load.reload} />
  const videos = load.data

  return (
    <div className="pl-videos">
      {videos.length === 0 ? (
        canRefresh ? (
          <EmptyState title="No videos picked yet. They arrive every Sunday, or pick them now." actionLabel="Pick this week's videos" onAction={() => void refresh()} />
        ) : (
          <p className="pl-hint">No videos this week.</p>
        )
      ) : (
        <ul className="pl-video-list">
          {videos.map((v) => (
            <VideoRow key={v.id} video={v} onFeedback={(f) => void feedback(v, f)} onOpen={() => void open(v)} />
          ))}
        </ul>
      )}
      {canRefresh && videos.length > 0 ? (
        <Button variant="quiet" busy={busy} onClick={() => void refresh()}>
          Pick more videos
        </Button>
      ) : null}
      {note ? (
        <p className="pl-hint" role="status">
          {note}
        </p>
      ) : null}
    </div>
  )
}
