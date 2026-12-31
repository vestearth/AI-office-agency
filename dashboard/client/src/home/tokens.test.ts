import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { colorsFrom } from '../views/office/scene/officeColors'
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

const tokensOf = (dir: string): Map<string, string> => declarations(rootBlock(read(`../${dir}/tokens.css`)))
const legacy = declarations(rootBlock(read('../styles/globals.css')))

const resolveIn = (tokens: Map<string, string>, name: string): string => {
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

const FRAME_VALUES: Record<string, Record<string, string>> = {
  frame: {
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
    '--usage-ok': 'var(--g-other)',
    '--usage-warn': 'var(--tone-you)',
    '--usage-full': 'var(--tone-problem)',
    '--tool-claude': '#a78bfa',
    '--tool-codex': '#b6e36a',
    '--tool-grok': '#ff7ad9',
    '--rail-from': '#6657f5',
    '--rail-to': '#3b2db8',
    '--rail-width': '68px',
    '--col-left': '236px',
    '--col-right': '372px',
    '--font-sans': '"IBM Plex Sans Thai", "Thonburi", system-ui, sans-serif',
    '--font-mono': '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  },
  'frame-a': {
    '--bg': '#0a0912',
    '--surface-glass': 'rgba(20,15,38,.6)',
    '--surface-panel': 'rgba(15,13,28,.86)',
    '--surface-solid': '#14111f',
    '--surface-raised': '#191530',
    '--rim': 'rgba(190,170,255,.17)',
    '--rim-strong': 'rgba(255,255,255,.22)',
    '--text-1': '#f1eefb',
    '--text-2': '#b9b3d1',
    '--text-3': '#948eb0',
    '--tone-you': '#f5b759',
    '--tone-pick': '#b7a2ff',
    '--tone-done': '#63d6c1',
    '--tone-problem': '#ff9483',
    '--g-you': 'var(--tone-you)',
    '--g-work': 'var(--text-2)',
    '--g-other': 'var(--text-2)',
    '--g-hold': 'var(--text-3)',
    '--g-quiet': 'var(--tone-problem)',
    '--g-close': 'var(--tone-done)',
    '--usage-ok': 'var(--text-2)',
    '--usage-warn': 'var(--tone-you)',
    '--usage-full': 'var(--tone-problem)',
    '--tool-claude': '#a78bfa',
    '--tool-codex': '#b6e36a',
    '--tool-grok': '#ff7ad9',
    '--col-left': '236px',
    '--col-right': '380px',
    '--font-sans': '"IBM Plex Sans Thai", "Thonburi", system-ui, sans-serif',
    '--font-mono': '"IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace',
  },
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

const SRC_DIR = fileURLToPath(new URL('..', import.meta.url))
const FRAME_DIRS = ['frame', 'frame-a'].filter((d) => existsSync(join(SRC_DIR, d)))

describe('the token list matches what the base reads', () => {
  const files = readdirSync(SRC_DIR, { recursive: true, encoding: 'utf8' })
    .map((f) => join(SRC_DIR, f))
    .filter((p) => !FRAME_DIRS.some((d) => p.startsWith(join(SRC_DIR, d) + '/')))
    .filter((p) => /\.(css|ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p))
  const text = files.map((f) => ({ f, t: readFileSync(f, 'utf8') }))
  const reads = new Set(text.flatMap(({ t }) => [...t.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((m) => m[1])))
  const declared = new Set([
    ...text.filter(({ f }) => f.endsWith('.css')).flatMap(({ t }) => [...t.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1])),
    ...text.filter(({ f }) => f.endsWith('.tsx')).flatMap(({ t }) => [...t.matchAll(/['"](--[a-z0-9-]+)['"](?:\s+as\s+string)?\]?\s*:/g)].map((m) => m[1])),
  ])

  it('every name in the token list is read by the base', () => {
    expect(TOKEN_NAMES.filter((n) => !reads.has(n))).toEqual([])
  })

  it('the base reads no variable a frame does not have to define', () => {
    expect(reads.size).toBeGreaterThan(0)
    expect([...reads].filter((n) => !declared.has(n) && !TOKEN_NAMES.includes(n))).toEqual([])
  })

  it('every frame named in the values table exists', () => {
    expect(FRAME_DIRS.length).toBeGreaterThan(0)
    expect(Object.keys(FRAME_VALUES).filter((d) => !FRAME_DIRS.includes(d))).toEqual([])
  })
})

describe.each(FRAME_DIRS)('frame tokens (%s)', (dir) => {
  const tokens = tokensOf(dir)
  const resolve = (name: string): string => resolveIn(tokens, name)

  it('the frame defines every token the base uses', () => {
    expect(TOKEN_NAMES.length).toBeGreaterThan(0)
    expect(TOKEN_NAMES).toEqual(expect.arrayContaining(['--usage-ok', '--usage-warn', '--usage-full']))
    for (const name of TOKEN_NAMES) expect(tokens.has(name), name).toBe(true)
  })

  it('each frame carries the values of the design doc', () => {
    expect(FRAME_VALUES[dir], `no values table for ${dir}`).toBeDefined()
    for (const [name, value] of Object.entries(FRAME_VALUES[dir])) expect(tokens.get(name), name).toBe(value)
  })

  it('the frame says it is dark, so the browser draws its own controls and scrollbars dark', () => {
    expect(rootBlock(read(`../${dir}/tokens.css`))).toMatch(/(?:^|[;\s])color-scheme:\s*dark;/)
  })

  it('the three AI colours read at 3:1 or better on every solid surface', () => {
    const surfaces = ['--bg', '--surface-solid', '--surface-raised'].map((n) => [n, parseColor(resolve(n))] as const)
    const low: string[] = []
    for (const tool of ['--tool-claude', '--tool-codex', '--tool-grok']) {
      for (const [sName, s] of surfaces) {
        const ratio = contrastRatio(parseColor(resolve(tool)), s)
        if (ratio < 3) low.push(`${tool} on ${sName} = ${ratio.toFixed(2)}`)
      }
    }
    expect(low).toEqual([])
    expect(tokens.get('--tool-claude')).toBe('#a78bfa')
  })

  it('the 3D office can read every colour and font it takes from the frame', () => {
    expect(() => colorsFrom(resolve)).not.toThrow()
    // The guard bites: a value only the browser can work out would leave the page without its scene.
    expect(() => colorsFrom((name) => (name === '--g-work' ? 'color-mix(in srgb, red, blue)' : resolve(name)))).toThrow('--g-work')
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
})

describe('frame tokens', () => {
  it('contrastRatio matches known pairs', () => {
    expect(contrastRatio(parseColor('#ffffff'), parseColor('#000000'))).toBeCloseTo(21, 2)
    expect(Number(contrastRatio(parseColor('#777777'), parseColor('#ffffff')).toFixed(2))).toBe(4.48)
  })

  it('parseColor reads hex and rgba, and over blends onto a solid colour', () => {
    expect(parseColor('#f5b759')).toEqual({ r: 245, g: 183, b: 89, a: 1 })
    expect(parseColor('rgba(17,17,24,.62)')).toEqual({ r: 17, g: 17, b: 24, a: 0.62 })
    expect(over(parseColor('rgba(255,255,255,.5)'), parseColor('#000000'))).toEqual({ r: 128, g: 128, b: 128, a: 1 })
  })

  it('the legacy variables all point at tokens', () => {
    for (const [name, value] of Object.entries(LEGACY)) expect(legacy.get(name), name).toBe(value)
    for (const [name, value] of legacy) expect(value, name).toMatch(/^var\(--[a-z0-9-]+\)$/)
  })
})

const FILL_VARS = [
  '--status-success',
  '--status-error',
  '--status-warning',
  '--status-running',
  '--status-queued',
  '--accent-color',
  '--accent-cyan',
]
const FILL_RE = new RegExp(`^var\\((${FILL_VARS.join('|')}|--tone-[a-z]+|--g-[a-z]+)\\)$`)

// Resolve a legacy variable (globals.css :root) through the token chain to a colour.
const resolveLegacy = (tokens: Map<string, string>, name: string): string => {
  const ref = legacy.get(name)?.match(/^var\((--[a-z0-9-]+)\)$/)
  if (!ref) throw new Error(`legacy ${name} is not a token reference`)
  return resolveIn(tokens, ref[1])
}

// Fills that carry no text: dots, bars and chart columns.
const NO_TEXT_FILLS = [
  '.timeline-dot', // 10px dot on the timeline
  '.flow-bar-fill', // progress bar fill
  '.flow-day-closed', // chart column
  '.flow-day-aborted', // chart column
]

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

describe.each(FRAME_DIRS)('text on status and accent fills (%s)', (dir) => {
  const tokens = tokensOf(dir)
  const resolve = (name: string): string => resolveIn(tokens, name)

  it('dark text reads on every status and accent fill', () => {
    const bg = parseColor(resolve('--bg'))
    const fills = [
      ...FILL_VARS.filter((n) => legacy.has(n)).map((n) => [n, resolveLegacy(tokens, n)] as const),
      ...[...tokens.keys()].filter((n) => /^--(tone-|g-)/.test(n)).map((n) => [n, resolve(n)] as const),
    ]
    expect(fills.length).toBe(7 + 4 + 6)
    const low = fills
      .map(([n, c]) => [n, contrastRatio(bg, parseColor(c))] as const)
      .filter(([, r]) => r < 4.5)
      .map(([n, r]) => `--bg on ${n} = ${r.toFixed(2)}`)
    expect(low).toEqual([])
  })

  it('a colour-mix fill that is not covered by the rule above still reads', () => {
    // .status-waiting_review: 70% --accent-cyan mixed with black, text var(--bg)
    const cyan = parseColor(resolveLegacy(tokens, '--accent-cyan'))
    const mixed = { r: Math.round(cyan.r * 0.7), g: Math.round(cyan.g * 0.7), b: Math.round(cyan.b * 0.7), a: 1 }
    expect(contrastRatio(parseColor(resolve('--bg')), mixed)).toBeGreaterThanOrEqual(4.5)
    const css = read('../styles/globals.css')
    expect(css).toMatch(/\.status-waiting_review \{[^}]*color: var\(--bg\);/)
  })
})

describe('text on status and accent fills', () => {
  it('no style rule puts light text on a status or accent fill', () => {
    const css = read('../styles/globals.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const bad: string[] = []
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = m[1].trim()
      const body = m[2]
      const fill = body.match(/(?:^|;|\s)background(?:-color)?\s*:\s*([^;]+?)\s*(?:;|$)/)
      if (!fill || !FILL_RE.test(fill[1])) continue
      if (NO_TEXT_FILLS.some((s) => selector.endsWith(s))) continue
      const color = body.match(/(?:^|;|\s)color\s*:\s*([^;]+?)\s*(?:;|$)/)
      if (!color || color[1] !== 'var(--bg)') bad.push(`${selector}: ${color ? color[1] : 'no color'}`)
    }
    expect(bad).toEqual([])
  })

  it('no inline style puts white text next to a status or accent fill', () => {
    const src = fileURLToPath(new URL('..', import.meta.url))
    const bad: string[] = []
    for (const f of walk(src).filter((p) => p.endsWith('.tsx'))) {
      const text = readFileSync(f, 'utf8')
      for (const m of text.matchAll(/\{[^{}]*\}/g)) {
        const obj = m[0]
        const hasFill = new RegExp(`background(Color)?\\s*:\\s*['"]?var\\((${FILL_VARS.join('|')})\\)`).test(obj)
        const white = /\bcolor\s*:\s*['"`]?(white|#fff|#ffffff)\b/i.test(obj)
        if (hasFill && white) bad.push(f)
      }
    }
    expect(bad).toEqual([])
  })
})
