export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

/** CSS custom properties the frame must define for the base to use. */
export const TOKEN_NAMES: readonly string[] = [
  '--bg',
  '--surface-glass',
  '--surface-panel',
  '--surface-solid',
  '--surface-raised',
  '--rim',
  '--rim-strong',
  '--text-1',
  '--text-2',
  '--text-3',
  '--tone-you',
  '--tone-pick',
  '--tone-done',
  '--tone-problem',
  '--g-you',
  '--g-work',
  '--g-other',
  '--g-hold',
  '--g-quiet',
  '--g-close',
  '--usage-ok',
  '--usage-warn',
  '--usage-full',
  '--rail-from',
  '--rail-to',
  '--rail-width',
  '--col-left',
  '--col-right',
  '--font-sans',
  '--font-mono',
]

/** Parse `#rrggbb` or `rgba(r,g,b,a)` (also `rgb(r,g,b)`). */
export function parseColor(css: string): Rgba {
  const value = css.trim()
  const hex = value.match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
  }
  const fn = value.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i)
  if (fn) {
    return { r: Number(fn[1]), g: Number(fn[2]), b: Number(fn[3]), a: fn[4] === undefined ? 1 : Number(fn[4]) }
  }
  throw new Error(`unsupported colour: ${css}`)
}

/** Blend a translucent colour over a solid one. */
export function over(top: Rgba, bottom: Rgba): Rgba {
  const mix = (t: number, b: number): number => Math.round(t * top.a + b * (1 - top.a))
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 }
}

function luminance({ r, g, b }: Rgba): number {
  const lin = (v: number): number => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** WCAG 2.1 contrast ratio of two opaque colours. */
export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const a = luminance(fg)
  const b = luminance(bg)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}
