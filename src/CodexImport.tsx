import { Database, Terminal } from 'lucide-react'
import { CodexContinue, validCheckpoint, type Checkpoint, type TurnReceipt } from './CodexContinue'
import { CheckoutDetails, type Checkout } from './CheckoutDetails'

const evidence = {
  pristine: 'The transcript was imported. No later turn is recorded.',
  started: 'A turn started. Its outcome is still unconfirmed.',
  failed: 'The latest turn failed. Check for partial work.',
  replied: 'Codex recorded a reply to the latest turn.',
  interrupted: 'Codex recorded an interruption. Check for partial work.',
  unverified: 'Canvas could not verify the previous import.',
  changed: 'The source or destination has changed since the previous import.',
  ambiguous: 'Canvas found more than one possible import.',
}
export type PreviousImport = { status: keyof typeof evidence; session?: string; turn?: string; checkpoint?: Checkpoint }
type Destination = { workspace: string; home: string; bytes: number; records?: number; revision: string; checkout?: Checkout | null }
export type ImportPreview = Destination & { previous?: PreviousImport | null }

export type ImportState =
  | { status: 'loading' }
  | { status: 'review'; id: string; details: Destination }
  | { status: 'error'; message: string; stage: 'preview' | 'import' }
  | { status: 'done'; id: string; details: Destination; session?: string; title?: string; receipt?: TurnReceipt
      previous?: Pick<PreviousImport, 'status' | 'turn'>; checkpoint?: Checkpoint }

// Only a preview without import evidence can ever enter the consent flow.
export function previewState(id: string, title: string | undefined, { previous, ...details }: ImportPreview): ImportState {
  if (previous == null) return { status: 'review', id, details }
  const status = typeof previous.status === 'string' && Object.hasOwn(evidence, previous.status) ? previous.status : 'unverified'
  const verified = !['changed', 'unverified', 'ambiguous'].includes(status)
  const session = verified && typeof previous.session === 'string' && previous.session.trim() ? previous.session : undefined
  const turn = session && typeof previous.turn === 'string' && previous.turn.trim() ? previous.turn : undefined
  const checkpoint = status === 'interrupted' && turn && typeof details.revision === 'string' && details.revision.trim() && validCheckpoint(previous.checkpoint)
    ? previous.checkpoint : undefined
  return { status: 'done', id, title, details, session, previous: { status, turn }, checkpoint }
}

const number = new Intl.NumberFormat('en-US')

export function CodexImport({ title, state, preview, available, approved, approvalSaved, remember, pending, setApproved, setRemember, revoke, reload, lock, onReceipt, onCheckpoint }: {
  title?: string; state: ImportState; preview: boolean; available: boolean; approved: boolean; pending: boolean
  approvalSaved: boolean; remember: boolean; setApproved: (value: boolean) => void; setRemember: (value: boolean) => void
  revoke: () => void; reload: () => void
  lock: (busy: boolean) => void; onReceipt: (session: string, receipt: TurnReceipt) => void
  onCheckpoint: (turn: string, checkpoint?: Checkpoint) => void
}) {
  const previous = state.status === 'done' ? state.previous : undefined
  return <section className="codex-import" aria-label="Codex CLI import" data-previous={previous?.status}>
    <h3><Database size={15} aria-hidden="true" /> {previous ? 'Previous Codex import' : state.status === 'done' ? 'Claude transcript in Codex' : 'Import the full Claude transcript'}</h3>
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
          <CheckoutDetails checkout={state.details.checkout} />
          <div><dt>Codex home</dt><dd><code>{state.details.home}</code></dd></div>
          <div><dt>Source file</dt><dd>{number.format(state.details.bytes)} bytes
            {state.details.records != null && <> · {number.format(state.details.records)} user and assistant {state.details.records === 1 ? 'record' : 'records'}</>}
          </dd></div>
          {previous && state.status === 'done' && state.session && <div><dt>Codex session</dt><dd><code>{state.session}</code></dd></div>}
          {previous?.turn && <div><dt>Latest turn</dt><dd><code>{previous.turn}</code></dd></div>}
        </dl>
        {state.status === 'review' ? <>
          <p>The full transcript may include sensitive messages and tool activity. The import creates a persistent, standalone Codex session on this Mac. Resuming it may share that history with the configured provider.</p>
          <p>Codex chooses which events to retain. Importing sends no task.</p>
          {state.details.checkout && <p>Canvas rechecks the branch, commit and Git index before import and send. Check unstaged changes and untracked files separately.</p>}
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
          {previous ? <div className="codex-import-evidence" role="status">
            <strong>{evidence[previous.status]}</strong>
            {!state.checkpoint && <p>{previous.status === 'interrupted' && 'No active checkpoint. '}Check Codex history before continuing.</p>}
          </div> : <div className="codex-import-result" role="status">
            <strong>{preview ? 'Simulated Codex import' : 'Codex session imported'}</strong>
            <p>{preview ? 'Example resume command for the simulated session' : 'To resume manually, use the working directory and Codex home shown above.'}</p>
            <code aria-label="Codex resume command"><Terminal size={14} aria-hidden="true" />codex resume {state.session}</code>
            <p>{preview ? 'The demo keeps this example until you reload.' : 'Enable Standalone sessions in Filter to find the imported session.'}</p>
          </div>}
          {state.session && (!previous || state.checkpoint) && <CodexContinue key={state.session + '/' + (state.receipt?.turn ?? previous?.turn ?? '')}
            session={state.session} workspace={state.details.workspace} checkout={state.details.checkout}
            source={{id:state.id, revision:state.details.revision}} checkpoint={state.checkpoint} savedTurn={previous?.turn} onCheckpoint={onCheckpoint}
            receipt={state.receipt} onReceipt={onReceipt} preview={preview} pending={pending} available={available} lock={lock} />}
        </>}
      </>}
  </section>
}
