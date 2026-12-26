import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { BarChart3, ExternalLink, Home, MoreHorizontal, Rocket, Sparkles } from 'lucide-react'
import './fonts.css'
import './tokens.css'
import './frame.css'
import type { FrameCount, FrameMenuItem, FrameProps } from '../home/frameContract'

// The four cards the frame draws; the contract carries all six groups.
const CARD_GROUPS: readonly FrameCount['group'][] = ['you', 'work', 'other', 'close']

const MENU_ICON: Record<string, typeof Home> = { home: Home, overview: BarChart3, release: Rocket }

const isActive = (item: FrameMenuItem): boolean => item.active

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
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])
  const Icon = MENU_ICON[item.id] ?? MoreHorizontal
  return (
    <li
      ref={box}
      className="frame-menu-entry"
      onKeyDown={(e) => {
        // Tab out of the sheet closes it (a blur handler would also fire on a mouse click in Safari).
        if (e.key === 'Tab') setTimeout(() => { if (!box.current?.contains(document.activeElement)) setOpen(false) }, 0)
      }}
    >
      <button
        ref={button}
        type="button"
        className="frame-menu-button"
        aria-expanded={open}
        aria-controls={open ? `frame-sheet-${item.id}` : undefined}
        aria-current={item.children.some(isActive) ? 'true' : undefined}
        data-active={item.children.some(isActive)}
        onClick={() => setOpen(!open)}
      >
        <Icon className="frame-menu-icon" aria-hidden="true" />
        <span className="frame-menu-label">{item.label}</span>
      </button>
      {open && (
        <ul id={`frame-sheet-${item.id}`} className="frame-sheet">
          {item.children.map((child) => (
            <li key={child.id}><SheetItem item={child} newTab={newTab} onChoose={() => { setOpen(false); button.current?.focus() }} /></li>
          ))}
        </ul>
      )}
    </li>
  )
}

function MenuLeaf({ item }: { item: FrameMenuItem }) {
  const Icon = MENU_ICON[item.id] ?? MoreHorizontal
  return (
    <li className="frame-menu-entry">
      <button
        type="button"
        className="frame-menu-button"
        aria-current={item.active ? 'page' : undefined}
        data-active={item.active}
        onClick={() => item.onSelect?.()}
      >
        <Icon className="frame-menu-icon" aria-hidden="true" />
        <span className="frame-menu-label">{item.label}</span>
      </button>
    </li>
  )
}

function CountCard({ count }: { count: FrameCount }) {
  return (
    <button type="button" className="frame-count" data-group={count.group} data-has={count.value !== null && count.value > 0} onClick={count.onSelect}>
      {count.value !== null
        ? <span className="frame-count-num">{count.value}</span>
        : count.busy
          ? <span className="frame-count-num" aria-busy="true" data-pending="" />
          : <span className="frame-count-num">{'\u2013'}</span>}
      <span className="frame-count-meta">
        <span className="frame-count-label">{count.label}</span>
        {count.sub !== '' && <span className="frame-count-sub">{count.sub}</span>}
      </span>
    </button>
  )
}

function Area({ className, children }: { className: string; children: ReactNode }) {
  return <div className={className}>{children}</div>
}

export default function Frame({ officeName, menu, labels, tools, notice, home, page }: FrameProps) {
  const cards = home ? CARD_GROUPS.flatMap((g) => home.counts.filter((c) => c.group === g)) : []
  return (
    <div className="frame-root" data-mode={home ? 'home' : 'page'}>
      <div className="frame-light" aria-hidden="true"><i /></div>
      <div className="frame-shell">
        <aside className="frame-rail">
          <span className="frame-mark" aria-hidden="true"><Sparkles size={18} /></span>
          <nav aria-label={labels.menu}>
            <ul className="frame-menu">
              {menu.map((item) => (item.children.length > 0
                ? <MenuGroup key={item.id} item={item} newTab={labels.newTab} />
                : <MenuLeaf key={item.id} item={item} />))}
            </ul>
          </nav>
        </aside>
        <div className="frame-stage">
          <header className="frame-top">
            <span className="frame-brand" title={officeName}>{officeName}</span>
            {home && <div className="frame-search">{home.search}</div>}
            <div className="frame-tools">{tools}</div>
          </header>
          {notice}
          {home ? (
            <div className="frame-home">
              <div className="frame-counts" role="group" aria-label={labels.counts}>
                {cards.map((count) => <CountCard key={count.group} count={count} />)}
              </div>
              <div className="frame-main">
                <Area className="frame-col frame-col-left">
                  <div className="frame-panel frame-projects">{home.projectPicker}</div>
                  <div className="frame-panel frame-days">{home.days}</div>
                </Area>
                <Area className="frame-col frame-col-center">{home.questions}</Area>
                <Area className="frame-col frame-col-right"><div className="frame-panel frame-tasks">{home.tasks}</div></Area>
              </div>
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
