// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coveredBy, keepClearOfDock } from './dockClear'

// happy-dom has no layout: every box below is handed in.
type Edges = { top: number; bottom: number; left?: number; right?: number }
const rect = ({ top, bottom, left = 0, right = 390 }: Edges) => new DOMRect(left, top, right - left, bottom - top)
function place(el: HTMLElement, edges: Edges | (() => Edges)): void {
  el.getBoundingClientRect = () => rect(typeof edges === 'function' ? edges() : edges)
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
  place(row, { top: rowTop, bottom: rowBottom })
  place(dock, { top: 653, bottom: 844 })
  place(inDock, { top: 798, bottom: 830 })
  return { box, row, dock, inDock }
}

/**
 * A page that really scrolls, on a screen 844 high: a 53px row moves with the page, and the 191px detail
 * moves with it too until its top reaches 653, where it sticks. `stuckAt: null` is a detail that never sticks.
 */
function scrollingPage(rowTop: number, dockTop: number, stuckAt: number | null = 653) {
  const { row, dock } = area(0, 0)
  let y = 0
  place(row, () => ({ top: rowTop - y, bottom: rowTop + 53 - y }))
  place(dock, () => {
    const top = stuckAt === null ? dockTop - y : Math.max(stuckAt, dockTop - y)
    return { top, bottom: top + 191 }
  })
  const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(((options: ScrollToOptions) => { y += options.top ?? 0 }) as typeof window.scrollBy)
  return { row, dock, scrollBy, scrolled: () => y }
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('coveredBy', () => {
  const dock = { top: 653, bottom: 844, left: 0, right: 390 }
  const across = { left: 0, right: 390 }
  it('is how far a box under the dock must move up to clear it', () => {
    expect(coveredBy({ top: 646, bottom: 698, ...across }, dock)).toBe(45)
    expect(coveredBy({ top: 792, bottom: 844, ...across }, dock)).toBe(191)
    expect(coveredBy({ top: 646.2, bottom: 698.4, ...across }, dock)).toBe(46)
  })
  it('is 0 for a box above the dock, one that only touches it, and one below it (off the screen)', () => {
    expect(coveredBy({ top: 593, bottom: 646, ...across }, dock)).toBe(0)
    expect(coveredBy({ top: 600, bottom: 653, ...across }, dock)).toBe(0)
    expect(coveredBy({ top: 844, bottom: 897, ...across }, dock)).toBe(0)
    expect(coveredBy({ top: 900, bottom: 953, ...across }, dock)).toBe(0)
  })
  it('is 0 for a box beside the dock: a detail pinned next to the list covers nothing in it', () => {
    const beside = { top: 0, bottom: 844, left: 390, right: 700 }
    expect(coveredBy({ top: 646, bottom: 698, ...across }, beside)).toBe(0)
    expect(coveredBy({ top: 646, bottom: 698, left: 700, right: 1000 }, beside)).toBe(0)
    expect(coveredBy({ top: 646, bottom: 698, left: 389, right: 391 }, { ...beside, top: 653 })).toBe(45)
  })
})

describe('keepClearOfDock', () => {
  it('scrolls the page by the covered distance when a pinned detail covers the element', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { row, dock } = area(698, 751)
    keepClearOfDock(row, dock)
    // At once, whatever scroll-behavior a frame sets: the boxes are measured again right after.
    expect(scrollBy).toHaveBeenCalledWith({ top: 98, behavior: 'instant' })
  })

  it('stops when the page cannot move any further', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    const { row, dock } = area(698, 751)
    keepClearOfDock(row, dock)
    expect(scrollBy).toHaveBeenCalledTimes(1)
  })

  it('a detail that has not reached the bottom edge yet moves with the page: the row is measured again until it is clear', () => {
    // The list starts low on the screen, so the detail hangs 35px below the edge: the first scroll (127) moves
    // both and leaves 35px of the row behind it, the second clears it.
    const { row, dock, scrollBy, scrolled } = scrollingPage(762, 688)
    keepClearOfDock(row, dock)
    expect(scrolled()).toBe(162)
    expect(row.getBoundingClientRect().bottom).toBe(dock.getBoundingClientRect().top)
    expect(scrollBy).toHaveBeenCalledTimes(2)
  })

  it('keeps going while the detail is still on its way to the edge', () => {
    const { row, dock, scrollBy, scrolled } = scrollingPage(810, 803)
    keepClearOfDock(row, dock)
    expect(scrolled()).toBe(210)
    expect(row.getBoundingClientRect().bottom).toBe(dock.getBoundingClientRect().top)
    expect(scrollBy).toHaveBeenCalledTimes(4)
  })

  it('gives up after 8 scrolls when the detail never lets go of the element', () => {
    const { row, dock, scrollBy } = scrollingPage(810, 803, null)
    keepClearOfDock(row, dock)
    expect(scrollBy).toHaveBeenCalledTimes(8)
  })

  it('does nothing when the detail is not stuck to an edge: static and relative sit in the flow, and fixed is not a way a frame pins it', () => {
    const scrollBy = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    for (const position of ['', 'static', 'relative', 'fixed']) {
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
    const beside = area(698, 751)
    place(beside.dock, { top: 0, bottom: 844, left: 390, right: 700 })
    keepClearOfDock(beside.row, beside.dock)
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
    expect(inner).toHaveBeenCalledWith({ top: 98, behavior: 'instant' })
    expect(page).not.toHaveBeenCalled()
  })
})
