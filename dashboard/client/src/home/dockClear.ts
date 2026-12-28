// A frame may pin the selected task's detail over the task list (frame A does, on a phone). A row
// behind the pinned detail still counts as in view for the browser, so nothing scrolls it out: the
// base does. CSS alone (scroll-margin, scroll-padding) is not enough: browsers differ on whether an
// element that is already in view is scrolled for it.

interface Box { top: number; bottom: number }

/** How far `el` must move up to clear a `dock` that covers it; 0 when the dock does not cover it. */
export function coveredBy(el: Box, dock: Box): number {
  return el.bottom > dock.top && el.top < dock.bottom ? Math.ceil(el.bottom - dock.top) : 0
}

/** What scrolls the content under a pinned element: its nearest scrolling ancestor, or the page. */
function scrollerOf(dock: Element): { scrollBy(options: ScrollToOptions): void } {
  for (let box = dock.parentElement; box && box !== document.body && box !== document.documentElement; box = box.parentElement) {
    const overflow = getComputedStyle(box).overflowY
    if (overflow === 'auto' || overflow === 'scroll' || overflow === 'hidden') return box
  }
  return window
}

/** Scrolls `el` out from under the detail when the frame has pinned the detail over it. */
export function keepClearOfDock(el: Element | null, dock: Element | null): void {
  if (!el || !dock || dock.contains(el)) return
  const position = getComputedStyle(dock).position
  if (position !== 'sticky' && position !== 'fixed') return
  const by = coveredBy(el.getBoundingClientRect(), dock.getBoundingClientRect())
  if (by > 0) scrollerOf(dock).scrollBy({ top: by })
}
