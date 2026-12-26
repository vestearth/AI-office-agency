import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The seam between the frame (src/frame/) and the base (src/home/ and the rest of src/).
const SRC = fileURLToPath(new URL('..', import.meta.url))
const FRAME = join(SRC, 'frame')
const HOME = join(SRC, 'home')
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

/** The colour literals a stylesheet writes itself (comments ignored). */
export function colourLiterals(css: string): string[] {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  return [...bare.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/g)].map((m) => m[0])
}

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

  it('base styles carry no colour of their own', () => {
    const sheets = all.filter((p) => inside(p, HOME) && p.endsWith('.css'))
    const bad = sheets.flatMap((f) => colourLiterals(readFileSync(f, 'utf8')).map((c) => `${rel(f)}: ${c}`))
    expect(bad).toEqual([])
  })

  it('the colour check sees a hex value, rgb and hsl, and skips comments and var()', () => {
    expect(colourLiterals('a{color:#fff}')).toEqual(['#fff'])
    expect(colourLiterals('a{color:rgba(0,0,0,.5)}')).toEqual(['rgba('])
    expect(colourLiterals('a{color:hsl(1 2% 3%)}')).toEqual(['hsl('])
    expect(colourLiterals('/* #fff */ a{color:var(--text-1);margin:#x}')).toEqual([])
  })

  it('no Thai text is written inside a home component', () => {
    const files = all.filter((p) => (inside(p, HOME) || inside(p, FRAME)) && p.endsWith('.tsx') && !p.endsWith('.test.tsx'))
    const bad = files.filter((f) => THAI.test(readFileSync(f, 'utf8'))).map(rel)
    expect(bad).toEqual([])
    expect(THAI.test('ก')).toBe(true)
    expect(THAI.test('abc')).toBe(false)
  })
})
