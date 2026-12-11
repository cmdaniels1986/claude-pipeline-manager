import type { LogEntry, LogEntryKind } from '../../shared/types'

/**
 * Turns Claude Code's per-session transcript (<configDir>/projects/<dir>/<sessionId>.jsonl)
 * into short plain-English log lines: what you asked, what Claude ran (using the
 * tool's own one-line description where it has one), what it said, and failures.
 * Pure — no fs — so it can be tested against sample lines.
 */

type Block = {
  type?: string
  text?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
}

type Record_ = {
  type?: string
  subtype?: string
  uuid?: string
  timestamp?: string
  isMeta?: boolean
  isSidechain?: boolean
  durationMs?: number
  operation?: string
  content?: unknown
  message?: { id?: string; role?: string; content?: string | Block[] }
}

const MAX_TEXT = 2000

function basename(p: unknown): string {
  if (typeof p !== 'string' || !p) return ''
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p
}

function clip(s: string, n: number): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > n ? one.slice(0, n - 1) + '…' : one
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/** One line describing a tool call, e.g. "Reading App.tsx" or "Running: Show git status". */
export function describeToolUse(name: string, input: Record<string, unknown> = {}): string {
  const desc = str(input.description).trim()
  switch (name) {
    case 'Bash':
    case 'PowerShell':
      return desc ? `Running: ${desc}` : `Running: ${clip(str(input.command), 120)}`
    case 'Read':
      return `Reading ${basename(input.file_path) || 'a file'}`
    case 'Edit':
    case 'MultiEdit':
      return `Editing ${basename(input.file_path) || 'a file'}`
    case 'Write':
      return `Writing ${basename(input.file_path) || 'a file'}`
    case 'NotebookEdit':
      return `Editing notebook ${basename(input.notebook_path)}`
    case 'Grep':
      return `Searching code for "${clip(str(input.pattern), 60)}"`
    case 'Glob':
      return `Finding files matching ${clip(str(input.pattern), 80)}`
    case 'WebSearch':
      return `Searching the web: ${clip(str(input.query), 100)}`
    case 'WebFetch':
      return `Opening web page ${clip(str(input.url), 100)}`
    case 'Agent':
    case 'Task':
      return `Started a helper agent: ${clip(desc || str(input.prompt), 100)}`
    case 'TodoWrite':
      return 'Updating its to-do list'
    case 'AskUserQuestion':
      return 'Asking you a question'
    case 'Skill':
      return `Using skill ${str(input.skill)}`
    case 'ToolSearch':
      return 'Loading more tools'
    default: {
      if (desc) return desc
      const mcp = /^mcp__(.+?)__(.+)$/.exec(name)
      if (mcp) return `Using ${mcp[1]}: ${mcp[2].replace(/_/g, ' ')}`
      return `Using ${name}`
    }
  }
}

/** First meaningful line of a tool_result's content (for error lines). */
function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((c) => (c && typeof c === 'object' && typeof (c as Block).text === 'string' ? (c as Block).text : ''))
      .join(' ')
  }
  return ''
}

/** Slash commands arrive wrapped, e.g. <command-name>/clear</command-name>. */
function userText(raw: string): string | null {
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(raw)
  if (cmd) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(raw)?.[1]?.trim()
    return `ran ${cmd[1].trim()}${args ? ' ' + args : ''}`
  }
  // local command output, caveats, system reminders: not something the user typed
  if (raw.trimStart().startsWith('<')) return null
  const t = raw.trim()
  return t ? t : null
}

export class TranscriptFormatter {
  /** tool_use id -> tool name, so an error result can say which tool failed */
  private toolNames = new Map<string, string>()
  /** guards against a block being written twice (streaming rewrites) */
  private seen = new Set<string>()
  /** a queued mid-turn message shows up again later as a normal prompt */
  private recentPrompts: string[] = []

  /** Feed one raw JSONL line; returns zero or more log entries. */
  push(line: string): LogEntry[] {
    let rec: Record_
    try {
      rec = JSON.parse(line)
    } catch {
      return []
    }
    if (!rec || typeof rec !== 'object' || rec.isSidechain) return []
    const time = rec.timestamp ? Date.parse(rec.timestamp) || Date.now() : Date.now()
    const out: LogEntry[] = []
    const add = (kind: LogEntryKind, text: string, key: string): void => {
      if (!text || this.seen.has(key)) return
      this.seen.add(key)
      out.push({ time, kind, text })
    }

    if (rec.type === 'queue-operation' && rec.operation === 'enqueue') {
      const t = userText(str(rec.content))
      if (t) {
        this.notePrompt(t)
        add('you', t, `q:${rec.timestamp}:${t}`)
      }
      return out
    }

    if (rec.type === 'system' && rec.subtype === 'turn_duration' && typeof rec.durationMs === 'number') {
      add('turn', `Finished (${fmtDuration(rec.durationMs)})`, `turn:${rec.uuid ?? rec.timestamp}`)
      return out
    }

    const msg = rec.message
    if (!msg) return out

    if (rec.type === 'user' && !rec.isMeta) {
      if (typeof msg.content === 'string') {
        const t = userText(msg.content)
        if (t && !this.isRecentPrompt(t)) add('you', t, `u:${rec.uuid}`)
        return out
      }
      for (const [i, b] of (msg.content ?? []).entries()) {
        if (b.type === 'text' && typeof b.text === 'string') {
          const t = userText(b.text)
          if (t && !this.isRecentPrompt(t)) add('you', t, `u:${rec.uuid}:${i}`)
        } else if (b.type === 'tool_result' && b.is_error) {
          const tool = this.toolNames.get(b.tool_use_id ?? '') ?? 'A step'
          const why = clip(resultText(b.content), 220)
          add('error', `${tool} failed${why ? ': ' + why : ''}`, `e:${b.tool_use_id}`)
        }
      }
      return out
    }

    if (rec.type === 'assistant' && Array.isArray(msg.content)) {
      for (const [i, b] of msg.content.entries()) {
        if (b.type === 'tool_use' && b.name) {
          if (b.id) this.toolNames.set(b.id, b.name)
          add('tool', describeToolUse(b.name, b.input ?? {}), `t:${b.id ?? `${msg.id}:${i}`}`)
        } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
          const t = b.text.trim()
          add('claude', t.length > MAX_TEXT ? t.slice(0, MAX_TEXT) + '…' : t, `a:${rec.uuid ?? msg.id}:${i}`)
        }
      }
    }
    return out
  }

  private notePrompt(t: string): void {
    this.recentPrompts.push(t)
    if (this.recentPrompts.length > 20) this.recentPrompts.shift()
  }

  private isRecentPrompt(t: string): boolean {
    const i = this.recentPrompts.indexOf(t)
    if (i < 0) return false
    this.recentPrompts.splice(i, 1)
    return true
  }
}

function fmtDuration(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

const LABEL: Record<LogEntryKind, string> = {
  you: 'You',
  claude: 'Claude',
  tool: '  >',
  error: '  !',
  turn: '  -',
  info: '  ~'
}

/** The plain-text form written to the .log file. */
export function formatEntry(e: LogEntry): string {
  const d = new Date(e.time)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const ss = String(d.getSeconds()).padStart(2, '0')
  const prefix = `[${hh}:${mm}:${ss}] ${LABEL[e.kind]}${e.kind === 'you' || e.kind === 'claude' ? ':' : ''} `
  const pad = ' '.repeat(prefix.length)
  return prefix + e.text.split(/\r?\n/).join('\n' + pad) + '\n'
}
