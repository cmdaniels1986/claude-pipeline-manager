import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { LogEntry } from '../../../shared/types'

/** Separate live-log window for one terminal (#/log/<termId>?label=..&color=..).
 *  The OS title bar is painted in the terminal's color by the main process; this
 *  page matches it: header strip in the color, body in a dark tint of it. */

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function tint(hex: string, amount: number): string {
  const c = hexToRgb(hex) ?? [47, 230, 214]
  const b = [5, 10, 12]
  return `rgb(${c.map((v, i) => Math.round(b[i] + (v - b[i]) * amount)).join(', ')})`
}

function readableOn(hex: string): string {
  const rgb = hexToRgb(hex)
  if (!rgb) return '#eafbf7'
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.42 ? '#08110f' : '#eafbf7'
}

function clock(t: number): string {
  const d = new Date(t)
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':')
}

const MAX_SHOWN = 5000

export default function LogWindowApp(): React.JSX.Element {
  const hash = window.location.hash // "#/log/<id>?label=..&color=.."
  const [path, query = ''] = hash.slice(1).split('?')
  const termId = path.split('/')[2] ?? ''
  const params = new URLSearchParams(query)
  const [label, setLabel] = useState(params.get('label') ?? 'claude')
  const [color, setColor] = useState(params.get('color') ?? '#2fe6d6')
  const [entries, setEntries] = useState<LogEntry[]>([])
  const [state, setState] = useState<'loading' | 'on' | 'off'>('loading')
  const [follow, setFollow] = useState(true)
  const [note, setNote] = useState<string | null>(null)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let alive = true
    // main replies to the history call and streams new entries over the same
    // ordered channel, so anything arriving before the reply is already in it
    let loaded = false
    const off = window.api.onLogEntries((p) => {
      if (p.termId !== termId || !loaded) return
      setEntries((prev) => {
        const next = prev.concat(p.entries)
        return next.length > MAX_SHOWN ? next.slice(next.length - MAX_SHOWN) : next
      })
    })
    const offMeta = window.api.onLogMeta((m) => {
      if (m.termId !== termId) return
      if (m.label) setLabel(m.label)
      if (m.color !== undefined) setColor(m.color || '#2fe6d6')
    })
    void window.api.logHistory(termId).then((h) => {
      if (!alive) return
      if (!h) {
        setState('off')
        return
      }
      loaded = true
      setEntries(h.entries.slice(-MAX_SHOWN))
      setState('on')
    })
    return () => {
      alive = false
      off()
      offMeta()
    }
  }, [termId])

  useEffect(() => {
    document.title = `Log — ${label}`
  }, [label])

  useLayoutEffect(() => {
    const el = bodyRef.current
    if (el && follow) el.scrollTop = el.scrollHeight
  }, [entries, follow])

  const onScroll = (): void => {
    const el = bodyRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    if (atBottom !== follow) setFollow(atBottom)
  }

  const flash = (msg: string): void => {
    setNote(msg)
    window.setTimeout(() => setNote(null), 2200)
  }

  const copyAll = (): void => {
    const text = entries.map((e) => `[${clock(e.time)}] ${e.kind === 'you' ? 'You: ' : e.kind === 'claude' ? 'Claude: ' : ''}${e.text}`).join('\n')
    void navigator.clipboard.writeText(text).then(() => flash('Copied'))
  }

  const fg = readableOn(color)

  return (
    <div className="log-window" style={{ background: tint(color, 0.1), ['--log-accent' as string]: color }}>
      <header className="log-header" style={{ background: color, color: fg }}>
        <span className="log-title">📜 {label}</span>
        <span className="log-sub">live log</span>
        <span className="spacer" />
        {note && <span className="log-note">{note}</span>}
        <button style={{ color: fg, borderColor: fg }} onClick={copyAll} title="Copy the whole log">
          Copy
        </button>
        <button
          style={{ color: fg, borderColor: fg }}
          onClick={() =>
            void window.api.logReveal(termId).then((r) => {
              if (!r.ok) flash(r.error ?? 'No log file')
            })
          }
          title="Show the log file in Explorer (it is deleted when the terminal closes)"
        >
          📂 File
        </button>
      </header>

      <div className="log-body" ref={bodyRef} onScroll={onScroll}>
        {state === 'off' && <div className="log-empty">Live logging is off for this terminal.</div>}
        {state !== 'off' && entries.length === 0 && (
          <div className="log-empty">Waiting for the session to do something…</div>
        )}
        {entries.map((e, i) =>
          e.kind === 'turn' ? (
            <div key={i} className="log-turn">
              <span>
                {clock(e.time)} · {e.text}
              </span>
            </div>
          ) : (
            <div key={i} className={`log-row log-${e.kind}`}>
              <span className="log-time">{clock(e.time)}</span>
              <span className="log-who">
                {e.kind === 'you' ? 'You' : e.kind === 'claude' ? 'Claude' : e.kind === 'error' ? '⚠' : '›'}
              </span>
              <span className="log-text">{e.text}</span>
            </div>
          )
        )}
      </div>

      {!follow && entries.length > 0 && (
        <button className="log-follow" style={{ background: color, color: fg }} onClick={() => setFollow(true)}>
          ↓ Jump to latest
        </button>
      )}
    </div>
  )
}
