import { Button } from './Button'

export interface EmptyStateProps {
  /** What belongs here. */
  title: string
  /** The one action that fills it. */
  actionLabel: string
  onAction: () => void
}

export function EmptyState({ title, actionLabel, onAction }: EmptyStateProps) {
  return (
    <div className="state state-empty">
      <p className="state-text">{title}</p>
      <Button variant="secondary" onClick={onAction}>
        {actionLabel}
      </Button>
    </div>
  )
}

export interface ErrorStateProps {
  /** What broke. */
  title: string
  detail?: string | null
  onRetry: () => void
}

export function ErrorState({ title, detail, onRetry }: ErrorStateProps) {
  return (
    <div className="state state-error" role="alert">
      <p className="state-text">{title}</p>
      {detail ? <p className="state-detail">{detail}</p> : null}
      <Button variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}
