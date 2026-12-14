// Only synthetic sessions. Neither the installed CLIs nor the user's actual home are needed.
import { readFileSync, mkdtempSync, mkdirSync, realpathSync, writeFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { checkPortableExit } from './portable-exit.mjs'
import assert from 'node:assert/strict'

// Only explicit 0.8/0.9 installer baselines use the earlier four-source WebView probe.
const [path, mode, ...extra] = process.argv.slice(2)
assert.ok(!extra.length && [undefined, '--legacy-four', '--baseline', '--report-picker'].includes(mode),
  'Usage: portable-smoke.mjs [binary [--legacy-four | --baseline | --report-picker]]')
const legacy = mode === '--legacy-four'
// Leave ten seconds beyond the native deadline for process cleanup.
const portableTimeout = process.platform === 'darwin' ? 190000 : 130000
const binary = resolve(path || ('src-tauri/target/debug/universal-agent-canvas' + (process.platform === 'win32' ? '.exe' : '')))
// The Windows runner can provide an 8.3 alias for TEMP. Resolve the actual
// disk path before embedding the shared image in either synthetic transcript.
const temp = process.platform === 'win32'
  ? realpathSync.native(process.env.RUNNER_TEMP || tmpdir())
  : realpathSync(tmpdir())
const home = mkdtempSync(join(temp, 'canvas-platform-'))
// Keep these synthetic IDs in sync with portable_check.js.
const codexId = '22222222-2222-4222-8222-222222222222'
// Exercise a cross-provider collision in current builds. Older binaries use bare IDs.
const claudeId = legacy || mode === '--baseline' ? '11111111-1111-4111-8111-111111111111' : codexId
const antigravityId = '33333333-3333-4333-8333-333333333333'
const museId = '44444444-4444-4444-8444-444444444444'
const vscodeWorkspace = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const vscodeId = '55555555-5555-4555-8555-555555555555'
const copilotId = '66666666-6666-4666-8666-666666666666'

const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, '.codex') }
function run(flag) {
  return execFileSync(binary, [flag], {
    cwd: home, encoding: 'utf8', timeout: 45000, stdio: ['ignore', 'pipe', 'inherit'], env,
  }).trim().split('\n').at(-1)
}

function checkWindow() {
  const windows = process.platform === 'win32'
  const args = ['--portable-check']
  if (mode === '--report-picker') args.push('--report-picker-check')
  // Keep GTK progress live for the file picker driver. On Windows collect
  // diagnostics through process exit, including warnings after the UI result.
  const result = spawnSync(binary, args, {
    cwd: home, encoding: 'utf8', timeout: portableTimeout, maxBuffer: 4 * 1024 * 1024,
    stdio: ['ignore', 'pipe', windows ? 'pipe' : 'inherit'], env,
  })
  if (result.stderr) process.stderr.write(result.stderr)
  const receipt = checkPortableExit(result, { baseline: legacy || mode === '--baseline', windows })
  if (receipt.verified) console.log('Verified last-window close and process exit.')
  else console.log('Baseline UI only. Exit verification unavailable. Window class warnings:', receipt.warnings)
}

function writeRows(directory, name, rows) {
  mkdirSync(directory, { recursive: true })
  const file = join(directory, name)
  writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  // Stay within discovery, but past the 90 s activity transition. A slow
  // WebView must not change the proposed groups while approval is pending.
  const quiet = new Date(Date.now() - 5 * 60_000)
  utimesSync(file, quiet, quiet)
}

try {
  const empty = JSON.parse(run('--check'))
  assert.equal(empty.initial_nodes, 0)

  const day = ['2026', '12', '13']
  const createdAt = '2026-12-13T00:00:00Z'
  const hidden = 'Canvas hidden fixture:'
  const codeAware = empty.artifacts?.local_code === 0
  const sample = 'Canvas source.ts'
  const file = join(home,sample)
  const original = '// '+hidden+' local file body'
  if (codeAware) writeFileSync(file,original)
  const imagePath = join(home,'Canvas sample.png')
  writeFileSync(imagePath,readFileSync(new URL('../src-tauri/icons/32x32.png',import.meta.url)))
  const output = '![Sample](' + imagePath.replaceAll('\\','/') + ')\nPreview https://canvas.invalid/preview'
  writeRows(join(home, '.claude', 'projects', '-test'), `${claudeId}.jsonl`, [
    { type: 'user', message: { role: 'user', content: 'Claude portable message' } },
    { type: 'assistant', message: { role: 'assistant', content: output } },
    ...(codeAware ? [{type:'user',cwd:home,toolUseResult:{type:'update',filePath:sample},
      message:{content:[{type:'tool_result',content:'saved'}]}}] : []),
  ])
  writeRows(join(home, '.codex', 'sessions', ...day), `rollout-${codexId}.jsonl`, [
    { type: 'session_meta', payload: { id: codexId, cwd: home } },
    ...(codeAware ? [{type:'event_msg',payload:{type:'patch_apply_end',success:true,changes:{[sample]:{type:'update'}}}}] : []),
    { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{type:'output_text',text:output}] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Codex portable message' }] } },
  ])
  const antigravityLog = join(home, '.gemini', 'antigravity', 'brain', antigravityId, '.system_generated', 'logs')
  writeRows(antigravityLog, 'transcript.jsonl', [
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', status: 'DONE', created_at: createdAt,
      content: `<USER_REQUEST>Antigravity portable message</USER_REQUEST><ADDITIONAL_METADATA>${hidden} metadata</ADDITIONAL_METADATA>` },
    { type: 'PLANNER_RESPONSE', source: 'MODEL', status: 'DONE', created_at: createdAt,
      content: 'Antigravity portable answer', thinking: `${hidden} thinking`, output_tokens: 12,
      tool_calls: [{ name: 'antigravity_fixture_tool', args: { value: `${hidden} Antigravity tool args` } }] },
    { type: 'GENERIC', source: 'MODEL', status: 'DONE', created_at: createdAt, content: `${hidden} generic log` },
  ])
  writeRows(antigravityLog, 'transcript_full.jsonl', [
    { type: 'USER_INPUT', source: 'USER_EXPLICIT', status: 'DONE', created_at: createdAt, content: `${hidden} full transcript` },
  ])

  const museRecord = (sequence, payloadType, payload) => ({
    schema_version: 1, sequence, recorded_at: Date.parse(createdAt) * 1000 + sequence,
    stream: { kind: 'session', id: museId }, payload_type: payloadType, payload,
    record_type: 'event', durability: 'durable',
  })
  const museRun = (sequence, event) => museRecord(sequence, 'runtime.session', { kind: 'run', event })
  writeRows(join(home, '.local', 'share', 'muse', 'sessions', ...day, museId), 'session.jsonl', [
    museRecord(1, 'runtime.session.metadata', { kind: 'metadata', title: `${hidden} Muse metadata` }),
    museRecord(2, 'runtime.user_intent.accepted', {
      source_session_id: museId, surface: 'main', semantic_kind: { kind: 'chat' },
      refill_blocks: [{ kind: 'text', text: 'Muse portable message' }, { kind: 'image', text: `${hidden} image block` }],
      model_messages: [`${hidden} model messages`],
    }),
    museRun(3, { kind: 'started', prompt: `${hidden} run-start prompt` }),
    museRun(4, { kind: 'assistant_message_committed', phase: 'commentary', text: `${hidden} commentary` }),
    museRun(5, { kind: 'assistant_message_committed', phase: 'final', text: 'Muse portable answer' }),
    museRun(6, { kind: 'assistant_tool_calls_committed', tool_calls: [{ name: 'muse_fixture_tool', args: `${hidden} Muse tool args` }] }),
    museRun(7, { kind: 'tool_result_batch_committed', results: [`${hidden} tool results`] }),
  ])

  if (!legacy) {
    const config = process.platform === 'darwin' ? ['Library', 'Application Support']
      : process.platform === 'win32' ? ['AppData', 'Roaming'] : ['.config']
    const chats = join(home, ...config, 'Code', 'User', 'workspaceStorage', vscodeWorkspace, 'chatSessions')
    const timestamp = Date.parse(createdAt)
    writeRows(chats, `${vscodeId}.jsonl`, [
      { kind: 0, v: { version: 3, creationDate: timestamp, sessionId: vscodeId, requests: [], inputState: { text: `${hidden} VS Code draft` } } },
      { kind: 2, k: ['requests'], v: [{
        timestamp, message: { text: 'VS Code portable message' }, response: [
          { kind: 'thinking', value: `${hidden} VS Code reasoning` },
          { kind: 'toolInvocationSerialized', toolId: 'vscode_fixture_tool', invocationMessage: `${hidden} VS Code command` },
          { value: 'VS Code portable answer', isTrusted: false },
        ],
      }] },
    ])
    const copilotEvent = (index, type, data) => ({
      id: `77777777-7777-4777-8777-77777777777${index}`, timestamp: createdAt, type, data,
    })
    writeRows(join(home, '.copilot', 'session-state', copilotId), 'events.jsonl', [
      copilotEvent(1, 'session.start', { sessionId: copilotId, version: 1, producer: 'copilot-agent' }),
      copilotEvent(2, 'user.message', { source: 'user', content: 'Copilot CLI portable message', transformedContent: `${hidden} transformed prompt` }),
      copilotEvent(3, 'tool.execution_start', { toolName: 'copilot_fixture_tool', arguments: { secret: `${hidden} Copilot arguments` } }),
      copilotEvent(4, 'assistant.message', { content: 'Copilot CLI portable answer', reasoningText: `${hidden} Copilot reasoning` }),
    ])
  }

  const hiddenText = hidden + ' sample instructions'
  const automation = join(home, '.codex', 'automations', 'fixture')
  const skill = join(home, '.claude', 'scheduled-tasks', 'fixture')
  const desktop = join(home, process.platform === 'win32' ? 'AppData/Roaming' : 'Library/Application Support',
    'Claude', 'claude-code-sessions', 'fixture-profile', 'fixture-org')
  for (const dir of [automation, skill, desktop]) mkdirSync(dir,{recursive:true})
  writeFileSync(join(automation, 'automation.toml'), [
    'id="fixture"','name="Canvas morning report"','status="ACTIVE"','kind="cron"',
    'rrule="FREQ=DAILY;BYHOUR=9;BYMINUTE=0"', 'prompt="'+hiddenText+'"',
  ].join('\n'))
  writeFileSync(join(skill,'SKILL.md'),'---\nname: Canvas daily review\n---\n'+hiddenText)
  writeFileSync(join(desktop,'scheduled-tasks.json'), JSON.stringify({scheduledTasks:[
    {id:'fixture',enabled:true,displayName:'Canvas daily review',cronExpression:'0 9 * * *'},
    {id:'disabled',enabled:false,displayName:'Canvas archived task',cronExpression:'0 9 * * *'},
  ]}))
  const release=join(home,'.codex','plugins','cache','sample','fixture-kit','1.2.0')
  const folders=[join(release,'.codex-plugin'),join(release,'skills','audit'),join(home,'.claude','skills','audit')]
  for(const folder of folders) mkdirSync(folder,{recursive:true})
  const config=join(home,'.codex','config.toml')
  const settings='[plugins."fixture-kit@sample"]\nenabled = false\n'
  writeFileSync(config,settings)
  writeFileSync(join(folders[0],'plugin.json'),JSON.stringify({name:'fixture-kit',version:'1.2.0',description:hiddenText}))
  writeFileSync(join(folders[1],'SKILL.md'),hiddenText+' packaged')
  writeFileSync(join(folders[2],'SKILL.md'),hiddenText+' personal')
  writeFileSync(join(release,'.mcp.json'),JSON.stringify({mcpServers:{tickets:{command:hiddenText}}}))
  const found = JSON.parse(run('--check'))
  const count = legacy ? 4 : 6
  assert.equal(found.standalone, count)
  assert.equal(found.nonempty_details, count)
  // Older upgrade baselines do not have an artifact discovery command.
  if (found.artifacts) {
    assert.equal(found.artifacts.local_images,1)
    assert.equal(found.artifacts.web_links,1)
    assert.equal(found.artifacts.shared,codeAware?3:2)
    if(codeAware){
      assert.equal(found.artifacts.local_code,1)
      assert.equal(found.artifacts.write_links,2)
      console.log('Verified one local source with two recorded writes.')
    }
    console.log('Verified shared local image and preview URL from two synthetic sessions.')
  }
  if (!legacy) {
    for (const source of ['antigravity', 'muse', 'vscode', 'copilot']) {
      assert.equal(found[source], 1, `Expected one ${source} history`)
    }
  }
  checkWindow()
  if(codeAware)assert.equal(readFileSync(file,'utf8'),original)
  assert.equal(readFileSync(config,'utf8'),settings)
  console.log(process.platform, 'passed empty state, discovery, transcript and WebView interaction', { sessions: count })
} finally {
  rmSync(home, { recursive:true, force:true })
}
