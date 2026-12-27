import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Text checks on frame.css for the narrow-screen rules. How it looks is checked in a browser.

const css = readFileSync(join(__dirname, 'frame.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

type Media = { query: string; body: string }
type Rule = { selector: string; decls: string }

/** Split css into its `@media` blocks (matching braces by counting) and everything outside them. */
function splitMedia(text: string): { blocks: Media[]; outside: string } {
  const blocks: Media[] = []
  let outside = ''
  let i = 0
  while (i < text.length) {
    const at = text.indexOf('@media', i)
    if (at === -1) { outside += text.slice(i); break }
    outside += text.slice(i, at)
    const open = text.indexOf('{', at)
    let depth = 1
    let j = open + 1
    while (j < text.length && depth > 0) {
      if (text[j] === '{') depth++
      else if (text[j] === '}') depth--
      j++
    }
    blocks.push({ query: text.slice(at + 6, open).trim(), body: text.slice(open + 1, j - 1) })
    i = j
  }
  return { blocks, outside }
}

/** Flat rules `selector { decls }` of a block body (no nesting expected). */
function rulesOf(body: string): Rule[] {
  const out: Rule[] = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(body))) out.push({ selector: m[1].trim(), decls: m[2].trim() })
  return out
}

function declOf(decls: string, prop: string): string | null {
  const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(decls)
  return m ? m[1].trim() : null
}

/** The declarations of every rule in `body` whose selector list has an entry equal to `sel`. */
function declsFor(body: string, sel: string): string[] {
  return rulesOf(body)
    .filter((r) => r.selector.split(',').some((s) => s.trim() === sel))
    .map((r) => r.decls)
}

const { blocks, outside } = splitMedia(css)
const phone = blocks.find((b) => /max-width:\s*760px/.test(b.query))
const phoneBody = phone?.body ?? ''

describe('frame.css helpers can fail', () => {
  const sample = '.a{x:1}@media (max-width: 10px){.b{y:2}.c,.d{z:3;w:4}}@media (min-width:5px){.e{v:1}}.f{u:0}'
  it('splitMedia separates blocks from the rest', () => {
    const s = splitMedia(sample)
    expect(s.blocks.map((b) => b.query)).toEqual(['(max-width: 10px)', '(min-width:5px)'])
    expect(s.blocks[0].body).toBe('.b{y:2}.c,.d{z:3;w:4}')
    expect(s.outside).toBe('.a{x:1}.f{u:0}')
    expect(splitMedia('.a{x:1}').blocks).toEqual([])
  })
  it('rulesOf, declOf and declsFor read a rule', () => {
    const body = splitMedia(sample).blocks[0].body
    expect(rulesOf(body)).toEqual([{ selector: '.b', decls: 'y:2' }, { selector: '.c,.d', decls: 'z:3;w:4' }])
    expect(declOf('z:3;w:4', 'w')).toBe('4')
    expect(declOf('z:3;w:4', 'q')).toBeNull()
    expect(declsFor(body, '.d')).toEqual(['z:3;w:4'])
    expect(declsFor(body, '.zz')).toEqual([])
  })
  it('the phone block is found in frame.css', () => {
    expect(phone).toBeDefined()
  })
})

describe('frame A narrow screens', () => {
  it('the narrow screen docks the selected task at the bottom edge', () => {
    const dock = rulesOf(phoneBody).filter((r) => r.selector.endsWith('[data-dock="detail"]'))
    expect(dock.length).toBeGreaterThan(0)
    const decls = dock.map((r) => r.decls).join(';')
    expect(declOf(decls, 'position')).toBe('sticky')
    expect(declOf(decls, 'bottom')).toBe('0')
    expect(declOf(decls, 'max-height')).toMatch(/^\d+(\.\d+)?vh$/)
    expect(declsFor(phoneBody, '.frame-tasks').some((d) => declOf(d, 'overflow') === 'visible')).toBe(true)
  })

  it('nothing is docked on a wider screen', () => {
    expect(outside).not.toContain('data-dock')
    for (const b of blocks.filter((x) => x !== phone)) expect(b.body).not.toContain('data-dock')
  })

  it('the narrow screen follows the order of the design doc', () => {
    expect(declsFor(phoneBody, '.frame-main').some((d) => declOf(d, 'display') === 'contents')).toBe(true)
    const names = ['.frame-col-center', '.frame-search', '.frame-tasks', '.frame-side', '.frame-agents', '.frame-foot']
    const orders = names.map((n) => {
      const values = declsFor(phoneBody, n).map((d) => declOf(d, 'order')).filter((v): v is string => v !== null)
      expect(values.length, `${n} has an order`).toBeGreaterThan(0)
      return Number(values[values.length - 1])
    })
    expect(orders.every((n) => Number.isInteger(n))).toBe(true)
    for (let i = 1; i < orders.length; i++) expect(orders[i], `${names[i]} after ${names[i - 1]}`).toBeGreaterThan(orders[i - 1])
  })

  it("the frame uses the base's two breakpoints and no other", () => {
    const widths = blocks.flatMap((b) => [...b.query.matchAll(/max-width\s*:\s*([^)\s]+)\s*\)/g)].map((m) => m[1]))
    expect(widths.length).toBeGreaterThanOrEqual(3)
    for (const w of widths) expect(['1180px', '820px', '760px']).toContain(w)
    expect(blocks.some((b) => /min-width/.test(b.query))).toBe(false)
  })

  it('no rule gives the page a fixed width wider than a phone', () => {
    const wide: string[] = []
    for (const r of rulesOf(phoneBody)) {
      for (const prop of ['min-width', 'width']) {
        const v = declOf(r.decls, prop)
        const px = v ? /^(\d+(?:\.\d+)?)px$/.exec(v) : null
        if (px && Number(px[1]) > 380) wide.push(`${r.selector} ${prop}: ${v}`)
      }
    }
    expect(wide).toEqual([])
  })
})
