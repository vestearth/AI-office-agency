// A frame may pin the selected task's detail at the bottom edge, over the task list (frame A does, on a
// phone, with position: sticky). A row behind the pinned detail still counts as in view for the browser,
// so nothing scrolls it out: the base does. CSS alone (scroll-margin, scroll-padding) is not enough:
// browsers differ on whether an element that is already in view is scrolled for it.

interface Box { top: number; bottom: number; left: number; right: number }

/** How far `el` must move up to clear a `dock` that covers it; 0 when the dock does not cover it. */
export function coveredBy(el: Box, dock: Box): number {
  const covers = el.bottom > dock.top && el.top < dock.bottom && el.right > dock.left && el.left < dock.right
  return covers ? Math.ceil(el.bottom - dock.top) : 0
}

/** What scrolls the content under a sticky element: its nearest scrolling ancestor, or the page. */
function scrollerOf(dock: Element): { scrollBy(options: ScrollToOptions): void } {
  for (let box = dock.parentElement; box && box !== document.body && box !== document.documentElement; box = box.parentElement) {
    const overflow = getComputedStyle(box).overflowY
    if (overflow === 'auto' || overflow === 'scroll' || overflow === 'hidden') return box
  }
  return window
}

const MAX_SCROLLS = 8

/** Scrolls `el` out from under the detail when the frame has pinned the detail (position: sticky) over it. */
export function keepClearOfDock(el: Element | null, dock: Element | null): void {
  if (!el || !dock || dock.contains(el)) return
  if (getComputedStyle(dock).position !== 'sticky') return
  const scroller = scrollerOf(dock)
  // A detail that has not reached the edge it sticks to moves with the page, so one scroll can fall
  // short: measure again after each one, until the element is clear or the page stops moving.
  for (let scrolls = 0; scrolls < MAX_SCROLLS; scrolls += 1) {
    const before = el.getBoundingClientRect()
    const by = coveredBy(before, dock.getBoundingClientRect())
    if (by === 0) return
    scroller.scrollBy({ top: by, behavior: 'instant' })
    if (el.getBoundingClientRect().top === before.top) return
  }
}
