import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmdirSync, rmSync, statSync, unlinkSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import type { LogEntry } from '../../shared/types'
import { formatEntry, TranscriptFormatter } from './transcriptFormat'

/**
 * Live logging for terminals that opted in: tails each session's own transcript
 * (<configDir>/projects/<dir>/<sessionId>.jsonl — the session id IS the termId)
 * and writes readable lines to <userData>/logs/<folder>/<name>-<time>.log, while
 * pushing the same entries to any open log window. The log file is deleted when
 * the terminal is closed (or logging is turned off).
 */

const POLL_MS = 800
/** cap on bytes read per tick so a long existing transcript doesn't stall main */
const MAX_READ = 4 * 1024 * 1024
const MAX_ENTRIES = 5000

interface TermLog {
  termId: string
  cwd: string
  filePath: string
  entries: LogEntry[]
  formatter: TranscriptFormatter
  transcriptPath: string | null
  offset: number
  partial: Buffer
  attempts: number
  timer: NodeJS.Timeout
}

export interface SessionLoggerDeps {
  logsDir: string
  /** <configDir>/projects, where Claude Code keeps session transcripts */
  transcriptsRoot: string
  onEntries: (termId: string, entries: LogEntry[]) => void
}

function stamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function safeName(s: string): string {
  return (
    s
      .replace(/[^\w.-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 60) || 'terminal'
  )
}

export class SessionLogger {
  private logs = new Map<string, TermLog>()

  constructor(private deps: SessionLoggerDeps) {}

  /** Nothing survives an app restart (sessions die with the app), so any log
   *  file still on disk at startup belongs to a closed terminal: remove it. */
  sweep(): void {
    try {
      rmSync(this.deps.logsDir, { recursive: true, force: true })
    } catch {
      // locked by an editor — harmless, it's just a stale text file
    }
  }

  isLogging(termId: string): boolean {
    return this.logs.has(termId)
  }

  start(termId: string, cwd: string, label: string): string {
    const existing = this.logs.get(termId)
    if (existing) return existing.filePath
    const cwdBase = cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? 'project'
    const now = new Date()
    const filePath = join(
      this.deps.logsDir,
      safeName(cwdBase),
      `${safeName(label)}-${stamp(now)}-${termId.slice(0, 8)}.log`
    )
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, `Live log: ${label}\nFolder:   ${cwd}\nStarted:  ${now.toLocaleString()}\n\n`, 'utf8')
    const log: TermLog = {
      termId,
      cwd,
      filePath,
      entries: [],
      formatter: new TranscriptFormatter(),
      transcriptPath: null,
      offset: 0,
      partial: Buffer.alloc(0),
      attempts: 0,
      timer: setInterval(() => this.tick(log), POLL_MS)
    }
    this.logs.set(termId, log)
    this.tick(log)
    return filePath
  }

  /** Stop logging; by default the log file is deleted from disk. */
  stop(termId: string, deleteFile = true): void {
    const log = this.logs.get(termId)
    if (!log) return
    clearInterval(log.timer)
    this.logs.delete(termId)
    if (!deleteFile) return
    try {
      if (existsSync(log.filePath)) unlinkSync(log.filePath)
    } catch {
      // file open elsewhere; the startup sweep removes it next launch
    }
    try {
      rmdirSync(dirname(log.filePath)) // only succeeds when the folder is empty
    } catch {
      // other terminals' logs still in there
    }
  }

  stopAll(deleteFiles = true): void {
    for (const id of [...this.logs.keys()]) this.stop(id, deleteFiles)
  }

  history(termId: string): { entries: LogEntry[]; filePath: string } | null {
    const log = this.logs.get(termId)
    return log ? { entries: log.entries, filePath: log.filePath } : null
  }

  filePath(termId: string): string | null {
    return this.logs.get(termId)?.filePath ?? null
  }

  private locate(log: TermLog): string | null {
    const file = `${log.termId}.jsonl`
    const root = this.deps.transcriptsRoot
    // Claude Code names the folder after the cwd with non-alphanumerics dashed
    const guesses = [log.cwd.replace(/[^a-zA-Z0-9]/g, '-'), log.cwd.replace(/[\\/:]/g, '-')]
    for (const g of guesses) {
      const p = join(root, g, file)
      if (existsSync(p)) return p
    }
    // fall back to a scan of every project folder (every few ticks; cheap)
    if (log.attempts++ % 5 !== 0) return null
    try {
      for (const d of readdirSync(root)) {
        const p = join(root, d, file)
        if (existsSync(p)) return p
      }
    } catch {
      // no projects folder yet
    }
    return null
  }

  private tick(log: TermLog): void {
    if (!this.logs.has(log.termId)) return
    if (!log.transcriptPath) {
      log.transcriptPath = this.locate(log)
      if (!log.transcriptPath) return
    }
    let size: number
    try {
      size = statSync(log.transcriptPath).size
    } catch {
      return
    }
    if (size < log.offset) {
      // transcript was rewritten; start over
      log.offset = 0
      log.partial = Buffer.alloc(0)
    }
    if (size === log.offset) return
    const len = Math.min(size - log.offset, MAX_READ)
    const buf = Buffer.alloc(len)
    let fd: number | null = null
    try {
      fd = openSync(log.transcriptPath, 'r')
      readSync(fd, buf, 0, len, log.offset)
    } catch {
      return
    } finally {
      if (fd !== null) closeSync(fd)
    }
    log.offset += len
    // only complete lines; keep the tail (may end mid-character) for next tick
    const data = Buffer.concat([log.partial, buf])
    const lastNl = data.lastIndexOf(0x0a)
    if (lastNl < 0) {
      log.partial = data
      return
    }
    log.partial = data.subarray(lastNl + 1)
    const fresh: LogEntry[] = []
    for (const line of data.subarray(0, lastNl).toString('utf8').split('\n')) {
      if (line.trim()) fresh.push(...log.formatter.push(line))
    }
    if (!fresh.length) return
    log.entries.push(...fresh)
    if (log.entries.length > MAX_ENTRIES) log.entries.splice(0, log.entries.length - MAX_ENTRIES)
    try {
      appendFileSync(log.filePath, fresh.map(formatEntry).join(''), 'utf8')
    } catch {
      // disk hiccup — the window still gets the lines
    }
    this.deps.onEntries(log.termId, fresh)
  }
}
