// The contract between the frame (src/frame/) and the home page (src/home/). The frame takes its
// types from this file and nothing else of the base; the base reaches the frame only through
// App.tsx, which hands it these props. No text is written here: every label arrives as data.
import type { ReactNode } from 'react'
import type { HomeGroup } from '../../../shared/home'

/**
 * One entry of the frame's menu. A group (children, no target) opens a sheet of its children;
 * an external link has `href` and no `onSelect`.
 */
export interface FrameMenuItem {
  id: string
  label: string
  active: boolean
  onSelect: (() => void) | null
  href: string | null
  children: FrameMenuItem[]
}

/** One count card. `value` null = still loading (or the load failed); the `you` card counts questions, the others tasks. */
export interface FrameCount {
  group: HomeGroup
  label: string
  value: number | null
  /** With a null value: true while the load is under way (a skeleton), false when it failed (a dash). */
  busy: boolean
  sub: string
  onSelect: () => void
}

/**
 * The areas of the home layout. `counts` carries all six groups; the frame decides how many to draw.
 * An element of the base that wants the frosted glass of the main question card carries
 * `data-glass="ask"`; the frame styles it. The base marks the detail of the selected task with
 * `data-dock="detail"`; a frame may dock it (pin it beside or below the lists). When a frame pins it at the
 * bottom edge over the task list with `position: sticky`, the base scrolls a focused or newly chosen row
 * out from under it. Any other way of pinning it gets no such help.
 *
 * Structural classes a frame must provide: `frame-root` (carries `data-mode`, "home" or "page"),
 * `frame-home` and `frame-page`. The base CSS in home/home.css and usage/usage.css names `.frame-home`.
 */
export interface FrameHome {
  counts: FrameCount[]
  search: ReactNode
  projectPicker: ReactNode
  questions: ReactNode
  tasks: ReactNode
  days: ReactNode
  agents: ReactNode
  foot: ReactNode
}

export interface FrameProps {
  officeName: string
  menu: FrameMenuItem[]
  /** Accessible names of the menu (`<nav aria-label>`) and of the group of count cards; `newTab` is added to an external link's name. */
  labels: { menu: string; counts: string; newTab: string }
  /** Controls that are not part of the menu (health, retry), drawn in the top bar. */
  tools: ReactNode
  /** Banners above the content. */
  notice: ReactNode
  /** The home layout; null when an older page is shown instead. */
  home: FrameHome | null
  /** An older page, shown full width under the top bar; null when `home` is shown. */
  page: ReactNode | null
}
