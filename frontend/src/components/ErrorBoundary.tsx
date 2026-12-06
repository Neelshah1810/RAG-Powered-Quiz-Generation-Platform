import { Component } from 'react'
import type { ErrorInfo, ReactNode } from 'react'

interface Props {
  children?: ReactNode
  /** When this value changes (e.g. the route), the boundary clears its error. */
  resetKey?: unknown
  /** Render nothing on error instead of the error card (for non-essential UI). */
  silent?: boolean
}

interface State {
  error: Error | null
  resetKey?: unknown
}

export default class ErrorBoundary extends Component<Props, State> {
  public state: State = { error: null, resetKey: this.props.resetKey }

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo)
  }

  // When resetKey changes (e.g. the route), clear the error.
  public static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey }
    return null
  }

  public render() {
    if (!this.state.error) return this.props.children
    if (this.props.silent) return null

    return (
      <div className="card" style={{ padding: 32, maxWidth: 640, margin: '40px auto', textAlign: 'center' }}>
        <h2 style={{ color: 'var(--color-danger)', marginBottom: 8 }}>Something went wrong on this page</h2>
        <p className="text-muted" style={{ marginBottom: 16 }}>
          Try again, or use the menu to go somewhere else. If it keeps happening, tell your administrator.
        </p>
        {import.meta.env.DEV && (
          <pre style={{ textAlign: 'left', background: 'var(--color-surface-2)', padding: 12, borderRadius: 8, overflowX: 'auto', fontSize: 12 }}>
            {this.state.error.stack || String(this.state.error)}
          </pre>
        )}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 16 }}>
          <button className="btn btn-secondary" onClick={() => this.setState({ error: null })}>Try again</button>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload page</button>
        </div>
      </div>
    )
  }
}
