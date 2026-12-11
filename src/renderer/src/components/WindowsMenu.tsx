import { useEffect, useRef, useState } from 'react'

export type WindowsMenuItem =
  | { key: string; divider: true }
  | {
      key: string
      divider?: false
      label: string
      title?: string
      /** panel is open → ✓ */
      checked?: boolean
      /** small green dot (e.g. a dev server is running for the preview) */
      dot?: boolean
      disabled?: boolean
      onSelect: () => void
    }

/** The "🪟 Windows ▾" dropdown in the top bar: panel toggles + occasional tools,
 *  so the bar itself only carries New Terminal and Updates. */
export function WindowsMenu({ items }: { items: WindowsMenuItem[] }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const anyDot = items.some((i) => !i.divider && i.dot)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="windows-menu" ref={wrapRef}>
      <button
        className={open ? 'toggled' : ''}
        onClick={() => setOpen((v) => !v)}
        title="Panels and tools: Pipeline Graph, Goals & Tasks, Live Preview, Memory, Check login"
      >
        🪟 Windows ▾{anyDot ? <span className="preview-dot" /> : null}
      </button>
      {open && (
        <div className="windows-menu-list" role="menu">
          {items.map((item) =>
            item.divider ? (
              <div key={item.key} className="context-menu-divider" />
            ) : (
              <button
                key={item.key}
                role="menuitemcheckbox"
                aria-checked={!!item.checked}
                disabled={item.disabled}
                title={item.title}
                onClick={() => {
                  setOpen(false)
                  item.onSelect()
                }}
              >
                <span className="windows-menu-check">{item.checked ? '✓' : ''}</span>
                <span>{item.label}</span>
                {item.dot && <span className="preview-dot" />}
              </button>
            )
          )}
        </div>
      )}
    </div>
  )
}
