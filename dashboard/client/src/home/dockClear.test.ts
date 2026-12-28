// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coveredBy, keepClearOfDock } from './dockClear'

// happy-dom has no layout: every box below is handed in.
function place(el: HTMLElement, top: number, bottom: number): void {
  el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => ({}) })
}

/** A task area: a row and a detail under one parent. The detail is pinned at 653-844 unless told otherwise. */
function area(rowTop: number, rowBottom: number, position = 'sticky') {
  const box = document.createElement('div')
  const row = document.createElement('button')
  const dock = document.createElement('section')
  const inDock = document.createElement('button')
  dock.style.position = position
  dock.appendChild(inDock)
  box.append(row, dock)
  document.body.appendChild(box)
  place(row, rowTop, rowBottom)
  place(dock, 653, 844)
  place(inDock, 798, 830)
  return { box, row, dock, inDock }
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('coveredBy', () => {
  const dock = { top: 653, bottom: 844 }
  it('is how far a box under the dock must move up to clear it', () => {
    expect(coveredBy({ top: 646, bottom: 698 }, dock)).toBe(45)
    expect(coveredBy({ top: 792, bottom: 844 }, dock)).toBe(191)
    expect(coveredBy({ top: 646.2, bottom: 698.4 }, dock)).toBe(46)
  })
  it('is 0 for a box above the dock, one that only touches it, and one below it (off the screen)', () => {
    expect(coveredBy({ top: 593, bottom: 646 }, dock)).toBe(0)
    expect(coveredBy({ top: 600, bottom: 653 }, dock)).toBe(0)
    expect(coveredBy({ top: 844, bottom: 897 }, dock)).toBe(0)
    expect(coveredBy({ top: 900, bottom: 953 }, dock)).toBe(0)
  })
})

describe('keepClearOfDock', () => {
  it('scrolls the page by the covered distance when a pinned detail covers the element', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { row, dock } = area(698, 751)
    keepClearOfDock(row, dock)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenCalledWith({ top: 98 })
  })

  it('a detail pinned with position fixed counts too', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { row, dock } = area(698, 751, 'fixed')
    keepClearOfDock(row, dock)
    expect(scrollBy).toHaveBeenCalledWith({ top: 98 })
  })

  it('does nothing when the detail is not pinned: it then sits in the flow and covers nothing', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    for (const position of ['', 'static', 'relative']) {
      const { row, dock } = area(698, 751, position)
      keepClearOfDock(row, dock)
    }
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('does nothing for an element the detail does not cover', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const above = area(400, 453)
    keepClearOfDock(above.row, above.dock)
    const below = area(900, 953)
    keepClearOfDock(below.row, below.dock)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('leaves the detail and what is inside it alone: scrolling to a pinned element only moves the page', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { dock, inDock } = area(400, 453)
    keepClearOfDock(inDock, dock)
    keepClearOfDock(dock, dock)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('does nothing without an element or without a detail', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { row, dock } = area(698, 751)
    keepClearOfDock(null, dock)
    keepClearOfDock(row, null)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('scrolls the box the detail is pinned in when that is not the page', () => {
    const page = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { box, row, dock } = area(698, 751)
    box.style.overflowY = 'auto'
    const inner = vi.fn()
    box.scrollBy = inner
    keepClearOfDock(row, dock)
    expect(inner).toHaveBeenCalledWith({ top: 98 })
    expect(page).not.toHaveBeenCalled()
  })
})
