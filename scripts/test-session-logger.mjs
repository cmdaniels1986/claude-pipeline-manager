// Tests the live-logging pipeline: transcript lines -> readable entries -> log file,
// plus deletion of the file on stop. Run with `npm run test:logging`.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { SessionLogger, TranscriptFormatter, describeToolUse, formatEntry } from '../out/.sessionlogger-under-test.mjs'

let failed = 0
const ok = (cond, msg) => {
  if (cond) console.log('  ok   ' + msg)
  else {
    failed++
    console.log('  FAIL ' + msg)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- formatter -------------------------------------------------------------
console.log('formatter')
ok(describeToolUse('Bash', { command: 'git status', description: 'Show working tree status' }) === 'Running: Show working tree status', 'Bash uses its description')
ok(describeToolUse('Read', { file_path: 'C:\\x\\App.tsx' }) === 'Reading App.tsx', 'Read shows the file name')
ok(describeToolUse('mcp__graph__tasks_add_goal', {}) === 'Using graph: tasks add goal', 'MCP tools are named readably')

const f = new TranscriptFormatter()
const ts = '2026-12-11T15:00:00.000Z'
const L = (o) => JSON.stringify({ timestamp: ts, uuid: Math.random().toString(36).slice(2), ...o })
let out = f.push(L({ type: 'user', message: { role: 'user', content: 'add a logging checkbox' } }))
ok(out.length === 1 && out[0].kind === 'you' && out[0].text === 'add a logging checkbox', 'user prompt -> You')
out = f.push(L({ type: 'user', isMeta: true, message: { role: 'user', content: 'hidden caveat' } }))
ok(out.length === 0, 'meta user lines are skipped')
out = f.push(L({ type: 'user', message: { role: 'user', content: '<command-name>/clear</command-name><command-args></command-args>' } }))
ok(out[0]?.text === 'ran /clear', 'slash command is shown as "ran /clear"')
out = f.push(L({ type: 'user', message: { role: 'user', content: '<local-command-stdout>x</local-command-stdout>' } }))
ok(out.length === 0, 'command output is skipped')
out = f.push(L({ type: 'assistant', message: { id: 'm1', content: [{ type: 'thinking', thinking: 'secret' }] } }))
ok(out.length === 0, 'thinking is never logged')
out = f.push(L({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls', description: 'List files' } }] } }))
ok(out[0]?.kind === 'tool' && out[0].text === 'Running: List files', 'tool call -> step line')
out = f.push(L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'Exit code 1\nnope' }] } }))
ok(out[0]?.kind === 'error' && out[0].text.startsWith('Bash failed: Exit code 1'), 'failed tool -> error line naming the tool')
out = f.push(L({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: 'fine' }] } }))
ok(out.length === 0, 'successful tool results are not logged')
out = f.push(L({ type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'Done, the checkbox is in.' }] } }))
ok(out[0]?.kind === 'claude' && out[0].text === 'Done, the checkbox is in.', 'assistant text -> Claude line')
out = f.push(L({ type: 'system', subtype: 'turn_duration', durationMs: 75000 }))
ok(out[0]?.kind === 'turn' && out[0].text === 'Finished (1m 15s)', 'turn end -> divider with duration')
out = f.push(L({ type: 'queue-operation', operation: 'enqueue', content: 'also rename tabs' }))
ok(out[0]?.kind === 'you', 'message typed mid-turn is logged')
out = f.push(L({ type: 'user', message: { role: 'user', content: 'also rename tabs' } }))
ok(out.length === 0, '...and not logged twice when it is delivered')
out = f.push(L({ type: 'assistant', isSidechain: true, message: { id: 'm3', content: [{ type: 'text', text: 'sub' }] } }))
ok(out.length === 0, 'sub-agent lines are skipped')
ok(f.push('{not json').length === 0, 'bad JSON is ignored')
const multi = formatEntry({ time: Date.parse(ts), kind: 'claude', text: 'line one\nline two' })
ok(/\] Claude: line one\n {10,}line two\n$/.test(multi), 'multi-line text is indented in the file')

// ---- real transcript (if one is given) ---------------------------------------
const real = process.argv[2]
if (real && existsSync(real)) {
  const rf = new TranscriptFormatter()
  const entries = readFileSync(real, 'utf8').split('\n').filter(Boolean).flatMap((l) => rf.push(l))
  const kinds = entries.reduce((m, e) => ((m[e.kind] = (m[e.kind] ?? 0) + 1), m), {})
  console.log('real transcript:', JSON.stringify(kinds))
  ok(entries.length > 0 && kinds.you > 0 && kinds.tool > 0, 'real transcript produces prompts and steps')
  console.log('  sample:\n' + entries.slice(0, 8).map((e) => '    ' + formatEntry(e).trimEnd().split('\n')[0]).join('\n'))
}

// ---- logger: tail, write, delete -------------------------------------------
console.log('logger')
const root = mkdtempSync(join(tmpdir(), 'cpm-logtest-'))
const transcriptsRoot = join(root, 'projects')
const logsDir = join(root, 'logs')
const cwd = 'C:\\Work\\my_proj.v2'
const termId = '11111111-2222-3333-4444-555555555555'
const tDir = join(transcriptsRoot, cwd.replace(/[^a-zA-Z0-9]/g, '-'))
mkdirSync(tDir, { recursive: true })
const tPath = join(tDir, termId + '.jsonl')

const pushed = []
const logger = new SessionLogger({ logsDir, transcriptsRoot, onEntries: (id, e) => pushed.push(...e) })
const filePath = logger.start(termId, cwd, 'Delilah boss fight')
ok(existsSync(filePath) && filePath.includes('Delilah-boss-fight'), 'log file created with the tab name')
ok(readFileSync(filePath, 'utf8').startsWith('Live log: Delilah boss fight'), 'log file has a header')

await sleep(300) // transcript doesn't exist yet: logger keeps looking
appendFileSync(tPath, L({ type: 'user', message: { role: 'user', content: 'hello there' } }) + '\n')
// write a line in two halves to prove partial lines wait for their newline
const half = L({ type: 'assistant', message: { id: 'm9', content: [{ type: 'tool_use', id: 'tx', name: 'Read', input: { file_path: 'a/b/c.ts' } }] } })
appendFileSync(tPath, half.slice(0, 40))
await sleep(1900)
ok(pushed.length === 1 && pushed[0].text === 'hello there', 'finds the transcript once it appears and logs the prompt')
appendFileSync(tPath, half.slice(40) + '\n')
await sleep(1000)
ok(pushed.length === 2 && pushed[1].text === 'Reading c.ts', 'a line split across writes is logged once complete')
const text = readFileSync(filePath, 'utf8')
ok(text.includes('You: hello there') && text.includes('> Reading c.ts'), 'entries are written to the file')
ok(logger.history(termId)?.entries.length === 2, 'history is kept for a newly opened window')

logger.stop(termId)
ok(!existsSync(filePath), 'stopping deletes the log file')
ok(!existsSync(join(logsDir, 'my_proj.v2')), '...and its now-empty folder')

const p2 = logger.start('abc', cwd, 'x')
logger.stopAll(true)
ok(!existsSync(p2), 'stopAll deletes every log file')

mkdirSync(join(logsDir, 'old'), { recursive: true })
appendFileSync(join(logsDir, 'old', 'left-over.log'), 'x')
logger.sweep()
ok(!existsSync(logsDir), 'startup sweep removes logs left by a crash')

rmSync(root, { recursive: true, force: true })
console.log(failed ? `\n${failed} FAILED` : '\nall passed')
process.exit(failed ? 1 : 0)
