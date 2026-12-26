import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The seam between the frame (src/frame/) and the base (src/home/, src/usage/ and the rest of src/).
const SRC = fileURLToPath(new URL('..', import.meta.url))
const FRAME = join(SRC, 'frame')
const HOME = join(SRC, 'home')
const USAGE = join(SRC, 'usage')
const SELF = fileURLToPath(import.meta.url)

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

const inside = (path: string, dir: string): boolean => path === dir || path.startsWith(dir + '/')
const rel = (path: string): string => relative(SRC, path)
const isSource = (p: string): boolean => /\.(ts|tsx)$/.test(p)

const IMPORT_RES = [
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bimport\(\s*['"]([^'"]+)['"]\s*\)/g,
]

/** Every relative specifier a file imports, resolved to a path without extension. */
export function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const out: string[] = []
  for (const re of IMPORT_RES) for (const m of text.matchAll(re)) if (m[1].startsWith('.')) out.push(resolve(dirname(file), m[1]))
  return out
}

/** The colour literals a file writes itself (comments ignored). */
export function colourLiterals(text: string): string[] {
  const bare = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  return [...bare.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(/g)].map((m) => m[0])
}

/** The rules of a stylesheet as [selector, body] pairs; at-rules are flattened to the rules inside. */
export function cssRules(css: string): { selector: string; body: string }[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m) => ({ selector: m[1].trim(), body: m[2] }))
    .filter((r) => !r.selector.startsWith('@') && !/^(from|to|\d+%)$/.test(r.selector))
}

const compoundsOf = (selector: string): string[] => selector.trim().split(/\s*[>+~]\s*|\s+/)

const THAI = /[\u0E00-\u0E7F]/

const all = walk(SRC).filter((p) => p !== SELF)

describe('seam between the frame and the base', () => {
  it('the base imports only the frame itself from the frame folder', () => {
    const importers = new Map<string, string[]>()
    for (const file of all.filter((p) => isSource(p) && !inside(p, FRAME))) {
      for (const target of importsOf(file)) {
        if (!inside(target, FRAME)) continue
        importers.set(file, [...(importers.get(file) ?? []), target])
      }
    }
    const app = join(SRC, 'App.tsx')
    expect(importers.get(app), 'App.tsx imports frame/Frame').toEqual([join(FRAME, 'Frame')])
    expect([...importers.keys()].map(rel)).toEqual(['App.tsx'])
  })

  it('the frame takes types from the contract and nothing else from the base', () => {
    const frameFiles = all.filter((p) => isSource(p) && inside(p, FRAME))
    expect(frameFiles.map(rel)).toContain('frame/Frame.tsx')
    const fromHome = new Set<string>()
    for (const file of frameFiles) {
      for (const target of importsOf(file)) if (inside(target, HOME)) fromHome.add(rel(target))
    }
    expect([...fromHome].sort()).toEqual(['home/frameContract'])
    for (const target of fromHome) expect(['home/frameContract', 'home/tokens']).toContain(target)
  })

  it('the frame stays out of the rest of the base too', () => {
    const bad: string[] = []
    for (const file of all.filter((p) => isSource(p) && inside(p, FRAME))) {
      for (const target of importsOf(file)) {
        if (!inside(target, FRAME) && !inside(target, HOME)) bad.push(`${rel(file)} -> ${rel(target)}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('the frame imports nothing from the usage folder', () => {
    const bad = all.filter((p) => isSource(p) && inside(p, FRAME))
      .flatMap((f) => importsOf(f).filter((t) => inside(t, USAGE)).map((t) => `${rel(f)} -> ${rel(t)}`))
    expect(bad).toEqual([])
  })

  it('base styles carry no colour of their own', () => {
    const sheets = all.filter((p) => (inside(p, HOME) || inside(p, USAGE)) && (p.endsWith('.css') || (p.endsWith('.tsx') && !p.endsWith('.test.tsx'))))
    expect(sheets.map(rel)).toEqual(expect.arrayContaining(['home/home.css', 'usage/usage.css', 'usage/UsageCard.tsx', 'usage/UsagePage.tsx']))
    const bad = sheets.flatMap((f) => colourLiterals(readFileSync(f, 'utf8')).map((c) => `${rel(f)}: ${c}`))
    expect(bad).toEqual([])
  })

  it('the colour check sees a hex value, rgb and hsl, and skips comments and var()', () => {
    expect(colourLiterals('a{color:#fff}')).toEqual(['#fff'])
    expect(colourLiterals('a{color:rgba(0,0,0,.5)}')).toEqual(['rgba('])
    expect(colourLiterals('a{color:hsl(1 2% 3%)}')).toEqual(['hsl('])
    expect(colourLiterals('a{color:oklch(1 2 3)}')).toEqual(['oklch('])
    expect(colourLiterals('a{background:color-mix(in srgb,red,blue)}')).toEqual(['color-mix('])
    expect(colourLiterals("const s = { color: '#abc' }")).toEqual(['#abc'])
    expect(colourLiterals('/* #fff */ a{color:var(--text-1);margin:#x}')).toEqual([])
  })

  it('no Thai text is written inside a home or usage component', () => {
    const files = all.filter((p) => (inside(p, HOME) || inside(p, USAGE) || inside(p, FRAME)) && p.endsWith('.tsx') && !p.endsWith('.test.tsx'))
    expect(files.map(rel)).toEqual(expect.arrayContaining(['usage/UsageCard.tsx', 'usage/UsagePage.tsx']))
    const bad = files.filter((f) => THAI.test(readFileSync(f, 'utf8'))).map(rel)
    expect(bad).toEqual([])
    expect(THAI.test('ก')).toBe(true)
    expect(THAI.test('abc')).toBe(false)
  })

  const frameCss = readFileSync(join(FRAME, 'frame.css'), 'utf8')
  const CONTEXT = /(?:^|;)\s*(?:z-index|transform|filter|backdrop-filter|-webkit-backdrop-filter|isolation|will-change|perspective|contain|clip-path|mask)\s*:|(?:^|;)\s*opacity\s*:\s*(?!1\s*(?:;|$))/

  it('the stage and the page create no stacking context, so an old dialog covers the rail', () => {
    const bad = cssRules(frameCss)
      .filter((r) => r.selector.split(',').some((sel) => /^\.frame-(stage|page)\b/.test(compoundsOf(sel).slice(-1)[0])))
      .filter((r) => CONTEXT.test(r.body))
      .map((r) => r.selector)
    expect(bad).toEqual([])
    expect(CONTEXT.test('z-index: 1')).toBe(true)
    expect(CONTEXT.test('display: flex; opacity: .5')).toBe(true)
    expect(CONTEXT.test('display: flex; gap: 12px')).toBe(false)
  })

  it('no frame rule can reach an element inside the old pages', () => {
    const bad: string[] = []
    for (const { selector } of cssRules(frameCss)) {
      for (const sel of selector.split(',').map((x) => x.trim())) {
        let parts = compoundsOf(sel)
        if (parts.length > 1 && parts[0].startsWith('.frame-root')) parts = parts.slice(1)
        const first = parts[0]
        const pageIndex = parts.findIndex((c) => c.startsWith('.frame-page'))
        if (!/^\.frame-[a-z-]+/.test(first) || first.startsWith('.frame-root') && parts.length > 1) bad.push(sel)
        else if (pageIndex !== -1 && pageIndex !== parts.length - 1) bad.push(sel)
      }
    }
    expect(bad).toEqual([])
  })

  it('the frame sets no font on the root, so old pages keep the body font', () => {
    const root = cssRules(frameCss).filter((r) => r.selector.split(',').some((s) => s.trim() === '.frame-root'))
    expect(root.length).toBeGreaterThan(0)
    for (const r of root) expect(r.body).not.toMatch(/(?:^|;)\s*(?:font|font-size|line-height|color)\s*:/)
  })
})
