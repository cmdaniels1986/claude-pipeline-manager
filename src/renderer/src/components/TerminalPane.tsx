import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebglAddon } from '@xterm/addon-webgl'
import { useEffect, useRef, useState } from 'react'
import { attachTermData, getTermTailText, useTerminalStore, type PaneRec } from '../stores/terminalStore'
import { ResumeBar } from './ResumeBar'
import { CostAdvisorBar } from './CostAdvisorBar'
import { fmtCost, fmtTokens } from './usageFormat'

const TERM_THEME = {
  background: '#050a0c',
  foreground: '#cdeae4',
  cursor: '#2fe6d6',
  cursorAccent: '#050a0c',
  selectionBackground: 'rgba(47,230,214,0.28)'
}

export function TerminalPane({
  pane,
  isActive = true,
  showHeader = true
}: {
  pane: PaneRec
  isActive?: boolean
  showHeader?: boolean
}): React.JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null)
  const startedRef = useRef(false)
  const termRef = useRef<Terminal | null>(null)
  const setLive = useTerminalStore((s) => s.setLive)
  const removePane = useTerminalStore((s) => s.removePane)
  const addPane = useTerminalStore((s) => s.addPane)
  const usage = useTerminalStore((s) => (pane.termId ? s.usage[pane.termId] : undefined))
  const resume = useTerminalStore((s) => (pane.termId ? s.resume[pane.termId] : undefined))
  const billingReal = useTerminalStore((s) => s.billingReal)
  const [showLog, setShowLog] = useState(false)
  const [showQueue, setShowQueue] = useState(false)
  const [pasteMsg, setPasteMsg] = useState<string | null>(null)
  const pasteTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!hostRef.current || startedRef.current) return
    startedRef.current = true
    const host = hostRef.current

    const term = new Terminal({
      allowProposedApi: true,
      fontFamily: '"Cascadia Mono", Consolas, monospace',
      fontSize: 13,
      scrollback: 8000,
      theme: TERM_THEME
    })
    termRef.current = term
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    term.open(host)
    // xterm sends most keys on keydown but leaves Space and A-Z to the keypress that
    // follows. The window can stop getting keypress events (seen after the PC wakes),
    // and then only those keys go missing; the graph's hold-Space-to-pan shortcut also
    // cancels Shift+Space. So type them on keydown too, like every other key.
    let afterDeadKey = false
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown' || ['Shift', 'CapsLock'].includes(ev.key)) return true
      // the character after a dead key (´ then E = É) is only known at keypress
      const accented = afterDeadKey
      afterDeadKey = ev.key === 'Dead'
      if (accented || ev.isComposing || ev.keyCode === 229) return true
      if (ev.ctrlKey || ev.altKey || ev.metaKey || !/^[A-Z ]$/.test(ev.key)) return true
      ev.preventDefault() // no keypress, or it would be typed twice
      ev.stopPropagation()
      term.input(ev.key, true)
      return false
    })
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => webgl.dispose())
      term.loadAddon(webgl)
    } catch {
      // WebGL unavailable — canvas renderer fallback is automatic
    }
    fit.fit()

    let detach: (() => void) | null = null
    let termId: string | null = null
    let disposed = false

    const wire = (id: string): void => {
      termId = id
      detach = attachTermData(id, (data) => term.write(data))
      term.onData((data) => window.api.termInput(id, data))
      term.focus()
    }

    if (pane.mode === 'attach' && pane.termId) {
      wire(pane.termId)
      // the session was rendering elsewhere: a resize at our (different) pane
      // size makes the TUI repaint its full screen here
      window.api.termResize(pane.termId, term.cols, term.rows)
    } else {
      // spawn only after the first fit so the CLI boots at the real pane size
      window.api
        .termCreate({
          cwd: pane.cwd,
          agentName: pane.agentName,
          model: pane.model,
          color: pane.color,
          dangerous: pane.dangerous,
          logging: pane.logging,
          label: pane.renamed ? pane.label : undefined,
          cols: term.cols,
          rows: term.rows
        })
        .then((info) => {
          if (disposed) {
            void window.api.termDispose(info.termId)
            return
          }
          setLive(pane.paneId, info.termId, info.label)
          wire(info.termId)
        })
        .catch((err) => {
          term.writeln(`\r\nFailed to start Claude: ${String(err)}`)
        })
    }

    let resizeTimer: number | undefined
    const observer = new ResizeObserver(() => {
      window.clearTimeout(resizeTimer)
      resizeTimer = window.setTimeout(() => {
        fit.fit()
        if (termId) window.api.termResize(termId, term.cols, term.rows)
      }, 100)
    })
    observer.observe(host)

    // xterm/ConPTY only carry text, so a pasted image is otherwise lost. Intercept
    // the paste in the capture phase (before xterm's own textarea handler runs), and
    // if the clipboard holds an image, spill it to a file in main and let it type the
    // path into the session. Plain-text pastes fall straight through to xterm.
    const flash = (msg: string): void => {
      setPasteMsg(msg)
      window.clearTimeout(pasteTimer.current)
      pasteTimer.current = window.setTimeout(() => setPasteMsg(null), 2800)
    }
    const onPaste = (e: ClipboardEvent): void => {
      if (!termId) return
      const items = e.clipboardData?.items
      const image = items && Array.from(items).find((it) => it.type.startsWith('image/'))
      if (!image) return // text paste — leave it for xterm
      // keep xterm from also pasting the image's (empty/garbage) text form
      e.preventDefault()
      e.stopPropagation()
      const file = image.getAsFile()
      if (!file) return
      const id = termId
      file
        .arrayBuffer()
        .then((buf) => window.api.termPasteImage(id, new Uint8Array(buf), file.type || 'image/png'))
        .then((res) =>
          flash(res.ok ? `📎 ${res.fileName} attached` : `⚠ ${res.error ?? 'Could not attach image'}`)
        )
        .catch((err) => flash(`⚠ ${String(err)}`))
    }
    host.addEventListener('paste', onPaste, true)

    return () => {
      disposed = true
      observer.disconnect()
      window.clearTimeout(resizeTimer)
      window.clearTimeout(pasteTimer.current)
      host.removeEventListener('paste', onPaste, true)
      detach?.()
      termRef.current = null
      term.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (isActive) termRef.current?.focus()
  }, [isActive])

  const close = (): void => {
    if (pane.termId) void window.api.termDispose(pane.termId)
    removePane(pane.paneId)
  }

  const restart = (): void => {
    // the ended session is finished with: release it (and delete its log file)
    if (pane.termId) void window.api.termDispose(pane.termId)
    addPane({
      cwd: pane.cwd,
      agentName: pane.agentName,
      model: pane.model,
      color: pane.color,
      dangerous: pane.dangerous,
      logging: pane.logging,
      label: pane.renamed ? pane.label : undefined
    })
    removePane(pane.paneId)
  }

  // a session that dies within a few seconds of launch almost certainly failed to
  // start (not logged in, bad flag, wrong CLI version) rather than exiting normally
  const exitedEarly = pane.status === 'exited' && pane.exitCode !== 0
  const crashLog = exitedEarly && pane.termId ? getTermTailText(pane.termId) : ''

  return (
    <div className="terminal-pane">
      {showHeader && (
        <div
          className="terminal-pane-header"
          style={pane.color ? { boxShadow: `inset 0 2px 0 ${pane.color}` } : undefined}
        >
          <span className="terminal-pane-title" title={pane.cwd}>
            {pane.color && <span className="agent-color-dot" style={{ background: pane.color }} />}
            {pane.label}
            <span className="terminal-pane-cwd"> — {pane.cwd}</span>
          </span>
          {pane.logging && pane.termId && (
            <button
              className="icon-button log-button"
              onClick={() => void window.api.logOpen(pane.termId!)}
              title="Live logging is on — open the log window"
            >
              📜
            </button>
          )}
          <button className="icon-button" onClick={close} title="Close terminal">
            ✕
          </button>
        </div>
      )}
      <div className="terminal-pane-body" ref={hostRef} />
      {pasteMsg && <div className="paste-toast">{pasteMsg}</div>}
      {pane.termId && (
        <ResumeBar termId={pane.termId} forceOpen={showQueue} onClose={() => setShowQueue(false)} />
      )}
      {pane.termId && pane.status !== 'exited' && <CostAdvisorBar termId={pane.termId} />}
      {usage && pane.status !== 'exited' && !resume?.limited && (
        <div
          className="usage-strip"
          title={
            (usage.model ? `model: ${usage.model}\n` : '') +
            'in = fresh full-price input · cached = cheap cache reads (~10× less) · out = generated'
          }
        >
          <span>↑ {fmtTokens(usage.inputTokens + usage.cacheCreationTokens)} in</span>
          {usage.cacheReadTokens > 0 && (
            <span className="usage-cache">⟳ {fmtTokens(usage.cacheReadTokens)} cached</span>
          )}
          <span>↓ {fmtTokens(usage.outputTokens)} out</span>
          {fmtCost(usage.costUsd) && (
            <span
              className="usage-cost"
              title={
                billingReal
                  ? 'Actual per-token API cost'
                  : 'Notional — your subscription is flat-rate, not billed per token'
              }
            >
              {billingReal ? '' : '≈ '}
              {fmtCost(usage.costUsd)}
            </span>
          )}
          <span className="spacer" />
          <button
            className="link-button"
            onClick={() => setShowQueue((v) => !v)}
            title="Queue prompts to run now, or automatically after your usage limit resets"
          >
            ⧗ Queue
          </button>
        </div>
      )}
      {pane.status === 'exited' && !resume?.limited && (
        <div className="terminal-pane-exitbar">
          <div className="exitbar-row">
            <span className={exitedEarly ? 'exit-bad' : 'exit-ok'}>
              {exitedEarly
                ? `⚠ Session failed to start (exit code ${pane.exitCode})`
                : `Session ended (exit code ${pane.exitCode ?? 0})`}
            </span>
            {exitedEarly && crashLog && (
              <button className="link-button" onClick={() => setShowLog((v) => !v)}>
                {showLog ? 'Hide output' : 'Show output'}
              </button>
            )}
            <span className="spacer" />
            <button onClick={restart}>↻ Restart</button>
            <button onClick={close}>Close</button>
          </div>
          {exitedEarly && (
            <div className="exitbar-hint">
              Common causes: Claude isn’t logged in on this machine (run <code>claude</code> in a
              terminal and log in), or a different CLI version. Use “Check login” in the toolbar to test.
            </div>
          )}
          {showLog && crashLog && <pre className="exitbar-log">{crashLog}</pre>}
        </div>
      )}
    </div>
  )
}
