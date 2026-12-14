import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '../ui'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/** A screen that throws must not take the dock down with it: show what broke and offer a retry. */
export class ScreenBoundary extends Component<Props, State> {
  override state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Screen crashed:', error, info.componentStack)
  }

  override render(): ReactNode {
    if (this.state.error === null) return this.props.children
    return (
      <div className="state state-error" role="alert">
        <p className="state-text">This screen hit a problem.</p>
        <p className="state-detail">{this.state.error.message}</p>
        <Button variant="secondary" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    )
  }
}
