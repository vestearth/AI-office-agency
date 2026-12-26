import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { TOKEN_NAMES, contrastRatio, over, parseColor } from './tokens'

const read = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const rootBlock = (css: string): string => {
  const m = css.match(/:root\s*\{([^}]*)\}/)
  if (!m) throw new Error('no :root block')
  return m[1]
}

const declarations = (block: string): Map<string, string> => {
  const out = new Map<string, string>()
  for (const m of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) out.set(m[1], m[2].trim())
  return out
}

const tokens = declarations(rootBlock(read('../frame/tokens.css')))
const legacy = declarations(rootBlock(read('../styles/globals.css')))

const resolve = (name: string): string => {
  let value = tokens.get(name)
  if (value === undefined) throw new Error(`missing token ${name}`)
  for (let i = 0; i < 5; i++) {
    const ref = value.match(/^var\((--[a-z0-9-]+)\)$/)
    if (!ref) return value
    value = tokens.get(ref[1])
    if (value === undefined) throw new Error(`dangling ${ref[1]}`)
  }
  throw new Error(`reference loop at ${name}`)
}

const FRAME_B: Record<string, string> = {
  '--bg': '#060609',
  '--surface-glass': 'rgba(17,17,24,.62)',
  '--surface-panel': 'rgba(15,15,21,.76)',
  '--surface-solid': '#0d0d12',
  '--surface-raised': '#14141b',
  '--rim': 'rgba(255,255,255,.1)',
  '--rim-strong': 'rgba(255,255,255,.22)',
  '--text-1': '#f3f1f8',
  '--text-2': '#bdb9cd',
  '--text-3': '#a29eb6',
  '--tone-you': '#f5b759',
  '--tone-pick': '#b7a2ff',
  '--tone-done': '#63d6c1',
  '--tone-problem': '#ff9483',
  '--g-you': 'var(--tone-you)',
  '--g-work': '#7cc4ff',
  '--g-other': '#b0bad8',
  '--g-hold': '#8d89a3',
  '--g-quiet': 'var(--tone-problem)',
  '--g-close': 'var(--tone-done)',
  '--rail-from': '#6657f5',
  '--rail-to': '#3b2db8',
  '--rail-width': '68px',
  '--col-left': '236px',
  '--col-right': '372px',
  '--font-sans': '"IBM Plex Sans Thai", "Thonburi", system-ui, sans-serif',
  '--font-mono': '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
}

const LEGACY: Record<string, string> = {
  '--bg-color': 'var(--bg)',
  '--sidebar-bg': 'var(--surface-solid)',
  '--card-bg': 'var(--surface-solid)',
  '--card-bg-elevated': 'var(--surface-raised)',
  '--text-primary': 'var(--text-1)',
  '--text-secondary': 'var(--text-2)',
  '--text-muted': 'var(--text-3)',
  '--accent-color': 'var(--tone-pick)',
  '--accent-cyan': 'var(--tone-done)',
  '--border-color': 'var(--rim)',
  '--status-success': 'var(--tone-done)',
  '--status-error': 'var(--tone-problem)',
  '--status-warning': 'var(--tone-you)',
  '--status-running': 'var(--g-work)',
  '--status-queued': 'var(--text-3)',
}

describe('frame tokens', () => {
  it('the frame defines every token the base uses', () => {
    expect(TOKEN_NAMES.length).toBeGreaterThan(0)
    for (const name of TOKEN_NAMES) expect(tokens.has(name), name).toBe(true)
  })

  it('frame B carries the values of the design doc', () => {
    for (const [name, value] of Object.entries(FRAME_B)) expect(tokens.get(name), name).toBe(value)
  })

  it('contrastRatio matches known pairs', () => {
    expect(contrastRatio(parseColor('#ffffff'), parseColor('#000000'))).toBeCloseTo(21, 2)
    expect(Number(contrastRatio(parseColor('#777777'), parseColor('#ffffff')).toFixed(2))).toBe(4.48)
  })

  it('parseColor reads hex and rgba, and over blends onto a solid colour', () => {
    expect(parseColor('#f5b759')).toEqual({ r: 245, g: 183, b: 89, a: 1 })
    expect(parseColor('rgba(17,17,24,.62)')).toEqual({ r: 17, g: 17, b: 24, a: 0.62 })
    expect(over(parseColor('rgba(255,255,255,.5)'), parseColor('#000000'))).toEqual({ r: 128, g: 128, b: 128, a: 1 })
  })

  it('every text colour reads at 4.5:1 or better on every surface', () => {
    const bg = parseColor(resolve('--bg'))
    const surfaces: Record<string, ReturnType<typeof parseColor>> = {
      '--bg': bg,
      '--surface-solid': parseColor(resolve('--surface-solid')),
      '--surface-raised': parseColor(resolve('--surface-raised')),
      '--surface-glass': over(parseColor(resolve('--surface-glass')), bg),
      '--surface-panel': over(parseColor(resolve('--surface-panel')), bg),
    }
    const texts = [...tokens.keys()].filter((n) => /^--(text-[123]|tone-|g-)/.test(n))
    expect(texts.length).toBe(13)
    const low: string[] = []
    for (const t of texts) {
      for (const [sName, s] of Object.entries(surfaces)) {
        const ratio = contrastRatio(parseColor(resolve(t)), s)
        if (ratio < 4.5) low.push(`${t} on ${sName} = ${ratio.toFixed(2)}`)
      }
    }
    expect(low).toEqual([])
  })

  it('the legacy variables all point at tokens', () => {
    for (const [name, value] of Object.entries(LEGACY)) expect(legacy.get(name), name).toBe(value)
    for (const [name, value] of legacy) expect(value, name).toMatch(/^var\(--[a-z0-9-]+\)$/)
  })
})
