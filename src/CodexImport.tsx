import { Database, Terminal } from 'lucide-react'
import { CodexContinue, type TurnReceipt } from './CodexContinue'

export type ImportPreview = { workspace: string; home: string; bytes: number; revision: string }

export type ImportState =
  | { status: 'loading' }
  | { status: 'review'; id: string; details: ImportPreview }
  | { status: 'error'; message: string }
  | { status: 'done'; details: ImportPreview; session: string; title?: string; receipt?: TurnReceipt }

const number = new Intl.NumberFormat('en-US')

export function CodexImport({ title, state, preview, available, approved, approvalSaved, remember, pending, setApproved, setRemember, revoke, reload, lock, onReceipt }: {
  title?: string; state: ImportState; preview: boolean; available: boolean; approved: boolean; pending: boolean
  approvalSaved: boolean; remember: boolean; setApproved: (value: boolean) => void; setRemember: (value: boolean) => void
  revoke: () => void; reload: () => void
  lock: (busy: boolean) => void; onReceipt: (session: string, receipt: TurnReceipt) => void
}) {
  return <section className="codex-import" aria-label="Codex CLI import">
    <h3><Database size={15} aria-hidden="true" /> {state.status === 'done' ? 'Claude transcript in Codex' : 'Import the full Claude transcript'}</h3>
    {preview && <p className="codex-import-demo">Demo mode uses a sample transcript. No files are read or written.</p>}
    {state.status === 'loading' ? <p role="status">Checking the transcript and destination…</p>
      : state.status === 'error' ? <div className="codex-import-error">
        <p className="handoff-problem" role="alert">{state.message}</p>
        <button type="button" className="toolbar-button" disabled={!available || pending} onClick={reload}>Review import again</button>
      </div>
      : <>
        <dl className="codex-import-details">
          <div><dt>Source chat</dt><dd>{(state.status === 'done' ? state.title : title) || 'Untitled session'}</dd></div>
          <div><dt>Working directory</dt><dd><code>{state.details.workspace}</code></dd></div>
          <div><dt>Codex home</dt><dd><code>{state.details.home}</code></dd></div>
          <div><dt>Transcript size</dt><dd>{number.format(state.details.bytes)} bytes</dd></div>
        </dl>
        {state.status === 'review' ? <>
          <p>The full transcript may include sensitive messages and tool activity. The import creates a persistent, standalone Codex session on this Mac. Resuming it may share that history with the configured provider.</p>
          <p>Codex chooses which events to retain. Importing sends no task.</p>
          {approvalSaved ? <div className="handoff-saved-approval">
            <span>Saved approval for this Codex home.</span>
            <button type="button" className="toolbar-button" disabled={pending} onClick={revoke}>Forget saved import approval</button>
          </div> : <div className="codex-import-approvals">
            <label className="codex-import-consent">
              <input type="checkbox" checked={approved} disabled={!available || pending} onChange={(event) => setApproved(event.target.checked)} />
              <span>I reviewed the destination and want to import the full transcript</span>
            </label>
            <label className="codex-import-remember">
              <input type="checkbox" checked={remember} disabled={!available || pending} onChange={(event) => setRemember(event.target.checked)} />
              <span>Remember my approval for this Codex home on this device</span>
            </label>
          </div>}
        </> : <>
          <div className="codex-import-result" role="status">
            <strong>{preview ? 'Simulated Codex import' : 'Codex session imported'}</strong>
            <p>{preview ? 'Example resume command for the simulated session' : 'To resume manually, use the working directory and Codex home shown above.'}</p>
            <code aria-label="Codex resume command"><Terminal size={14} aria-hidden="true" />codex resume {state.session}</code>
            <p>{preview ? 'The demo keeps this example until you reload.' : 'Enable Standalone sessions in Filter to find the imported session.'}</p>
          </div>
          <CodexContinue key={state.session} session={state.session} workspace={state.details.workspace}
            receipt={state.receipt} onReceipt={onReceipt} preview={preview} pending={pending} available={available} lock={lock} />
        </>}
      </>}
  </section>
}
