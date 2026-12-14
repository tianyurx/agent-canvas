import { Component, type ReactNode } from 'react'

type Props = {
  children: ReactNode
  enabled: boolean
  begin: () => (recovered: boolean) => void
  review: () => void
}
type State = { failed: boolean; notice: boolean }

// The boundary stays mounted when the graph is replaced. Limit the automatic
// retry to one per boundary, even when polling keeps delivering new props.
export class GraphRecovery extends Component<Props, State> {
  state: State = { failed: false, notice: false }
  private attempted = false
  private finish?: (recovered: boolean) => void

  static getDerivedStateFromError(): State {
    return { failed: true, notice: false }
  }

  componentDidCatch() {
    if (this.attempted) {
      this.report(false)
      return
    }
    this.attempted = true
    // Capture consent at the first fault. No exception or component stack
    // enters the report. Reporting problems must not interrupt local recovery.
    try { this.finish = this.props.begin() } catch { /* local recovery only */ }
    if (this.props.enabled) this.retry()
    else this.report(false)
  }

  componentDidUpdate(_: Props, previous: State) {
    // A child can throw during mount. Let React commit the resulting fallback
    // before announcing success, even if our own update already ran.
    if (previous.failed && !this.state.failed && this.finish) queueMicrotask(() => {
      if (!this.state.failed) this.report(true)
    })
  }

  componentWillUnmount() {
    this.finish = undefined
  }

  private report(recovered: boolean) {
    const done = this.finish
    this.finish = undefined
    try { done?.(recovered) } catch { /* keep the graph usable */ }
  }

  private retry = () => this.setState({ failed: false, notice: true })

  render() {
    if (this.state.failed) return <div className="canvas-warning" role="alert" style={{ flexWrap: 'wrap' }}>
      <span>Canvas couldn’t draw the graph. Your sessions are unchanged.</span>
      <button className="toolbar-button" onClick={this.retry}>Retry graph</button>
      <button className="toolbar-button" onClick={this.props.review}>Troubleshoot</button>
    </div>
    return <>
      {this.props.children}
      {this.state.notice && <div className="canvas-warning" role="status"
        style={{ position: 'absolute', bottom: 8, left: 8, right: 8, zIndex: 6, borderRadius: 8 }}>
        <span>Graph reopened. Card positions may have reset.</span>
        <button className="ca-shortcut" onClick={() => this.setState({ notice: false })}>Dismiss</button>
      </div>}
    </>
  }
}
