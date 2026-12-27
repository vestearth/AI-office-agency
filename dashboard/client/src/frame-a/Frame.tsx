import { useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import './fonts.css'
import './tokens.css'
import './frame.css'
import type { FrameCount, FrameMenuItem, FrameProps } from '../home/frameContract'
import { countState, stripCounts } from './frameParts'

function SheetItem({ item, newTab, onChoose }: { item: FrameMenuItem; newTab: string; onChoose: () => void }) {
  if (item.href !== null) {
    return (
      <a className="frame-sheet-item" href={item.href} target="_blank" rel="noopener noreferrer" aria-label={`${item.label} (${newTab})`} onClick={onChoose}>
        <span>{item.label}</span>
        <ExternalLink size={13} aria-hidden="true" />
      </a>
    )
  }
  return (
    <button
      type="button"
      className="frame-sheet-item"
      aria-current={item.active ? 'page' : undefined}
      onClick={() => { item.onSelect?.(); onChoose() }}
    >
      <span>{item.label}</span>
    </button>
  )
}

function MenuGroup({ item, newTab }: { item: FrameMenuItem; newTab: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLLIElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const closeToButton = () => { setOpen(false); button.current?.focus() }

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeToButton() }
    const onDown = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  const sheetId = `frame-sheet-${item.id}`
  return (
    <li
      ref={box}
      className="frame-menu-entry"
      onKeyDown={(e) => {
        // Focus moves after this event; a blur handler would also fire on a mouse click in Safari.
        if (e.key === 'Tab') setTimeout(() => { if (!box.current?.contains(document.activeElement)) setOpen(false) }, 0)
      }}
    >
      <button
        ref={button}
        type="button"
        className="frame-menu-button"
        aria-expanded={open}
        aria-controls={open ? sheetId : undefined}
        aria-current={item.children.some((child) => child.active) ? 'true' : undefined}
        onClick={() => setOpen(!open)}
      >
        {item.label}
      </button>
      {open && (
        <ul id={sheetId} className="frame-sheet">
          {item.children.map((child) => <li key={child.id}><SheetItem item={child} newTab={newTab} onChoose={closeToButton} /></li>)}
        </ul>
      )}
    </li>
  )
}

function MenuLeaf({ item }: { item: FrameMenuItem }) {
  return (
    <li className="frame-menu-entry">
      <button type="button" className="frame-menu-button" aria-current={item.active ? 'page' : undefined} onClick={() => item.onSelect?.()}>
        {item.label}
      </button>
    </li>
  )
}

function CountButton({ count }: { count: FrameCount }) {
  const state = countState(count)
  return (
    <button type="button" className="frame-count" data-group={count.group} data-has={count.value !== null && count.value > 0} onClick={count.onSelect}>
      {state === 'pending'
        ? <span className="frame-count-num" aria-busy="true" data-pending="" />
        : <span className="frame-count-num">{state === 'value' ? count.value : '\u2013'}</span>}
      <span className="frame-count-label">{count.label}</span>
    </button>
  )
}

export default function Frame({ officeName, menu, labels, tools, notice, home, page }: FrameProps) {
  return (
    <div className="frame-root" data-mode={home ? 'home' : 'page'}>
      <div className="frame-light" aria-hidden="true" />
      <div className="frame-shell">
        <div className="frame-stage">
          <header className="frame-top">
            <span className="frame-brand" title={officeName}>{officeName}</span>
            {home && (
              <div className="frame-counts" role="group" aria-label={labels.counts}>
                {stripCounts(home.counts).map((count) => <CountButton key={count.group} count={count} />)}
              </div>
            )}
            <nav className="frame-nav" aria-label={labels.menu}>
              <ul className="frame-menu">
                {menu.map((item) => (item.children.length > 0
                  ? <MenuGroup key={item.id} item={item} newTab={labels.newTab} />
                  : <MenuLeaf key={item.id} item={item} />))}
              </ul>
            </nav>
            <div className="frame-tools">{tools}</div>
          </header>
          {notice}
          {home ? (
            <div className="frame-home">
              <div className="frame-main">
                <aside className="frame-panel frame-side">
                  <div className="frame-projects">{home.projectPicker}</div>
                  <div className="frame-days">{home.days}</div>
                </aside>
                <div className="frame-col-center">{home.questions}</div>
                <div className="frame-panel frame-tasks">{home.tasks}</div>
              </div>
              <div className="frame-search">{home.search}</div>
              <div className="frame-agents">{home.agents}</div>
              <div className="frame-foot">{home.foot}</div>
            </div>
          ) : (
            <div className="frame-page">{page}</div>
          )}
        </div>
      </div>
    </div>
  )
}
