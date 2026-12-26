import { useEffect, useRef } from 'react'
import type { SearchResult } from './homeState'
import { EMPTY, PAGE_LABEL, closedHitText, searchCountText } from './homeText'

export interface SearchBoxProps {
  query: string
  result: SearchResult
  onQuery: (text: string) => void
  onEnter: () => void
  onEscape: () => void
  onOpenClosed: (taskId: string) => void
}

/** True while the person is typing in a field, where "/" is just a character. */
function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable
}

export default function SearchBox({ query, result, onQuery, onEnter, onEscape, onOpenClosed }: SearchBoxProps) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return
      e.preventDefault()
      input.current?.focus()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  return (
    <div className="home-find">
      <input
        ref={input}
        type="text"
        value={query}
        aria-label={PAGE_LABEL.search}
        placeholder={PAGE_LABEL.searchHint}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onEnter()
          else if (e.key === 'Escape') onEscape()
        }}
      />
      <output className="home-find-result" aria-live="polite">
        {result.kind === 'open' && searchCountText(result.count)}
        {result.kind === 'missing' && EMPTY.search}
        {result.kind === 'closed' && (
          <button type="button" className="home-link" onClick={() => onOpenClosed(result.taskId)}>{closedHitText(result.taskId)}</button>
        )}
      </output>
      {result.kind === 'idle' && <kbd aria-hidden="true">/</kbd>}
    </div>
  )
}
