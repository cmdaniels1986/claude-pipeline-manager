import { useEffect, useRef, useState } from 'react'
import { AGENT_COLORS } from '../../../shared/types'
import { useGraphStore } from '../graph/graphStore'
import { useTaskStore } from '../stores/taskStore'
import { useTerminalStore, type PaneRec } from '../stores/terminalStore'
import { collectActivity, describeTerminal } from './terminalActivity'
import { TerminalPane } from './TerminalPane'
import { modelLabel, usageBadge } from './usageFormat'

const STATUS_DOT: Record<PaneRec['status'], string> = {
  starting: '#e3b341',
  live: '#3fb950',
  exited: '#f85149'
}

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function rgba([r, g, b]: [number, number, number], a: number): string {
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

/** black or near-white text, whichever reads better on `hex` (WCAG luminance). */
function readableOn(hex: string): string {
  const rgb = hexToRgb(hex)
  if (!rgb) return 'var(--text)'
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 0.42 ? '#08110f' : '#eafbf7'
}

/** Active tab = filled with the color; inactive = a soft tint of it so the tab
 *  still reads as "that color" without drowning out the text. */
function tabStyle(color: string | undefined, active: boolean): React.CSSProperties | undefined {
  if (!color) return undefined
  const rgb = hexToRgb(color)
  if (!rgb) return undefined
  if (active) {
    return {
      background: color,
      color: readableOn(color),
      borderColor: color,
      boxShadow: `0 0 10px ${rgba(rgb, 0.4)}`
    }
  }
  return {
    background: rgba(rgb, 0.16),
    borderColor: rgba(rgb, 0.5),
    color: 'var(--text)'
  }
}

export function TerminalTabs({ onNewTerminal }: { onNewTerminal: () => void }): React.JSX.Element {
  const { panes, activePaneId, usage, billingReal, claudeSettings, setActive, removePane, releasePane, renamePane, recolorPane } =
    useTerminalStore()
  const effort = claudeSettings?.effort
  const globalModel = claudeSettings?.model ?? undefined
  // events the app recorded for each terminal (graph + goals/tasks), for the
  // "what did this terminal work on" tab tooltip
  const graphEvents = useGraphStore((s) => s.graph?.events)
  const mineEvents = useTaskStore((s) => s.mine?.events)
  const sharedEvents = useTaskStore((s) => s.shared?.events)
  const [menu, setMenu] = useState<{ x: number; y: number; paneId: string } | null>(null)
  const [renameText, setRenameText] = useState('')
  const renameRef = useRef<HTMLInputElement>(null)
  // double-click → rename right in the tab
  const [inline, setInline] = useState<{ paneId: string; text: string } | null>(null)
  const inlineRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (menu) renameRef.current?.select()
  }, [menu])

  useEffect(() => {
    if (inline) {
      inlineRef.current?.focus()
      inlineRef.current?.select()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inline?.paneId])

  const applyName = (pane: PaneRec, text: string): void => {
    const name = text.trim()
    if (name && name !== pane.label) {
      renamePane(pane.paneId, name)
      if (pane.termId) void window.api.termSetLabel(pane.termId, name)
    }
  }

  const commitInline = (): void => {
    if (!inline) return
    const pane = panes.find((p) => p.paneId === inline.paneId)
    if (pane) applyName(pane, inline.text)
    setInline(null)
  }

  const setLogging = (pane: PaneRec, on: boolean): void => {
    if (!pane.termId) return
    void window.api.logSetEnabled(pane.termId, on).then((r) => {
      if (r.ok && on) void window.api.logOpen(pane.termId!)
    })
  }

  const openMenu = (e: React.MouseEvent, pane: PaneRec): void => {
    e.preventDefault()
    setRenameText(pane.label)
    setMenu({ x: e.clientX, y: e.clientY, paneId: pane.paneId })
  }

  const popOut = (pane: PaneRec): void => {
    if (!pane.termId || pane.status !== 'live') return
    void window.api.termPopout({ termId: pane.termId })
    releasePane(pane.paneId)
  }

  const closeTab = (pane: PaneRec): void => {
    if (pane.termId) void window.api.termDispose(pane.termId)
    removePane(pane.paneId)
  }

  const commitRename = (pane: PaneRec): void => {
    applyName(pane, renameText)
    setMenu(null)
  }

  const recolor = (pane: PaneRec, color: string | undefined): void => {
    recolorPane(pane.paneId, color)
    if (pane.termId) void window.api.termSetColor(pane.termId, color ?? null)
  }

  const menuPane = menu ? panes.find((p) => p.paneId === menu.paneId) : undefined

  if (!panes.length) {
    return (
      <div className="empty-state">
        <h2>No terminals yet</h2>
        <p>Open a project folder and launch your first Claude terminal.</p>
        <button className="primary" onClick={onNewTerminal}>
          ＋ New Terminal
        </button>
      </div>
    )
  }

  const taskEvents = [...(mineEvents ?? []), ...(sharedEvents ?? [])]

  return (
    <div className="terminal-tabs">
      <div className="tab-bar">
        {panes.map((pane) => {
          const active = pane.paneId === activePaneId
          const workedOn = describeTerminal(pane, collectActivity(pane.termId, graphEvents, taskEvents))
          // the model actually running (from live telemetry) wins; before the first
          // metrics arrive we fall back to this session's launch model, then to the
          // global default from settings.json (so a fresh tab isn't blank)
          const liveModel = pane.termId ? usage[pane.termId]?.model : undefined
          const shownModel = liveModel ?? pane.model ?? globalModel
          const model = modelLabel(shownModel)
          const editing = inline?.paneId === pane.paneId
          return (
            <div
              key={pane.paneId}
              className={`tab${active ? ' active' : ''}${pane.color ? ' colored' : ''}`}
              style={tabStyle(pane.color, active)}
              title={pane.cwd}
              draggable={!editing}
              onClick={() => setActive(pane.paneId)}
              onDoubleClick={(e) => {
                e.preventDefault()
                setInline({ paneId: pane.paneId, text: pane.label })
              }}
              onContextMenu={(e) => openMenu(e, pane)}
              onDragEnd={(e) => {
                // dropped outside the app window → pop the terminal out
                if (e.screenX === 0 && e.screenY === 0) return // cancelled drag
                const outside =
                  e.screenX < window.screenX ||
                  e.screenX > window.screenX + window.outerWidth ||
                  e.screenY < window.screenY ||
                  e.screenY > window.screenY + window.outerHeight
                if (outside) popOut(pane)
              }}
            >
              {pane.busy && pane.status === 'live' ? (
                <span className="tab-spinner" title="Claude is working…" />
              ) : (
                <span className="tab-dot" style={{ background: STATUS_DOT[pane.status] }} />
              )}
              {editing ? (
                <input
                  ref={inlineRef}
                  className="tab-inline-rename"
                  value={inline.text}
                  maxLength={60}
                  spellCheck={false}
                  size={Math.max(8, Math.min(inline.text.length + 1, 40))}
                  onChange={(e) => setInline({ paneId: pane.paneId, text: e.target.value })}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onBlur={commitInline}
                  onKeyDown={(e) => {
                    e.stopPropagation()
                    if (e.key === 'Enter') commitInline()
                    else if (e.key === 'Escape') setInline(null)
                  }}
                />
              ) : (
                <span className="tab-label" title={`${workedOn}\n(double-click to rename)`}>
                  {pane.label}
                </span>
              )}
              {pane.logging && pane.termId && (
                <button
                  className="icon-button tab-log"
                  title="Live logging is on — open the log window"
                  onClick={(e) => {
                    e.stopPropagation()
                    void window.api.logOpen(pane.termId!)
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  📜
                </button>
              )}
              {model && (
                <span
                  className="tab-model"
                  title={`Model: ${shownModel}${liveModel ? '' : ' (from settings — live once this session sends a turn)'}`}
                >
                  {model}
                </span>
              )}
              {effort?.label && (
                <span
                  className="tab-effort"
                  title={`Thinking level: ${effort.label} (global — set with Shift+Tab in Claude)`}
                >
                  {effort.label}
                </span>
              )}
              {pane.termId && usage[pane.termId] && (
                <span className="tab-tokens" title="Session cost so far (≈ = notional; subscription is flat-rate)">
                  {usageBadge(usage[pane.termId], billingReal)}
                </span>
              )}
              <button
                className="icon-button tab-close"
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(pane)
                }}
                title="Close terminal"
              >
                ✕
              </button>
            </div>
          )
        })}
        <button className="tab-new" onClick={onNewTerminal} title="New terminal">
          ＋
        </button>
      </div>

      <div className="tab-stack">
        {panes.map((pane) => (
          <div
            key={pane.paneId}
            className="tab-stack-item"
            style={{ visibility: pane.paneId === activePaneId ? 'visible' : 'hidden' }}
          >
            <TerminalPane pane={pane} isActive={pane.paneId === activePaneId} showHeader={false} />
          </div>
        ))}
      </div>

      {menu && menuPane && (
        <>
          {/* clicking away keeps what was typed (Escape cancels) */}
          <div
            className="context-menu-backdrop"
            onClick={() => commitRename(menuPane)}
            onContextMenu={(e) => {
              e.preventDefault()
              commitRename(menuPane)
            }}
          />
          <div className="context-menu" style={{ left: menu.x, top: menu.y }}>
            <div className="context-menu-title">Rename tab</div>
            <input
              ref={renameRef}
              className="tab-rename-input"
              value={renameText}
              onChange={(e) => setRenameText(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(menuPane)
                else if (e.key === 'Escape') setMenu(null)
              }}
              placeholder="Tab name"
              maxLength={60}
            />
            <div className="context-menu-title">Color</div>
            <div className="tab-color-row">
              {AGENT_COLORS.map((c) => (
                <button
                  key={c}
                  className={`tab-swatch${menuPane.color === c ? ' selected' : ''}`}
                  style={{ background: c }}
                  title={c}
                  onClick={() => recolor(menuPane, c)}
                />
              ))}
              <button
                className={`tab-swatch tab-swatch-clear${menuPane.color ? '' : ' selected'}`}
                title="No color"
                onClick={() => recolor(menuPane, undefined)}
              >
                ⦸
              </button>
            </div>
            <div className="context-menu-divider" />
            {menuPane.logging ? (
              <>
                <button
                  onClick={() => {
                    commitRename(menuPane)
                    if (menuPane.termId) void window.api.logOpen(menuPane.termId)
                  }}
                >
                  📜 Open log window
                </button>
                <button
                  onClick={() => {
                    commitRename(menuPane)
                    setLogging(menuPane, false)
                  }}
                  title="Stops logging and deletes the log file"
                >
                  📜 Turn off live logging
                </button>
              </>
            ) : (
              <button
                disabled={!menuPane.termId}
                onClick={() => {
                  commitRename(menuPane)
                  setLogging(menuPane, true)
                }}
              >
                📜 Turn on live logging
              </button>
            )}
            <button
              disabled={menuPane.status !== 'live'}
              onClick={() => {
                setMenu(null)
                popOut(menuPane)
              }}
            >
              🗔 Move to its own window
            </button>
            <button
              onClick={() => {
                setMenu(null)
                closeTab(menuPane)
              }}
            >
              ✕ Close terminal
            </button>
          </div>
        </>
      )}
    </div>
  )
}
