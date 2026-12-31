import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Cursor was renamed Grok Build (docs/cursor.md). Ids keep the old name in lower case
// (cursor, cursor-agent, .cursor/); the product's name, written with a capital, is what
// a person would read, so no source line outside a comment may carry it.
const SRC = fileURLToPath(new URL('.', import.meta.url))
const SHARED = fileURLToPath(new URL('../../shared', import.meta.url))

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

const isSource = (p: string): boolean => /\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p) && !p.endsWith('.d.ts')

/** The file without block comments, lines that are only a comment, and the comment at the end of a line. */
export function withoutComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => (/^\s*\/\//.test(line) ? '' : line.replace(/\s\/\/ .*$/, '')))
    .join('\n')
}

describe('the renamed tool', () => {
  it('the comment stripper keeps code and drops comments', () => {
    expect(withoutComments("const a = 'Cursor' // Cursor\n// Cursor\n/* Cursor */ const b = 1")).toBe("const a = 'Cursor'\n\n const b = 1")
    expect(withoutComments("const url = 'http://x/Cursor'")).toBe("const url = 'http://x/Cursor'")
  })

  it('no client or shared source names the product Cursor outside a comment', () => {
    const hits: string[] = []
    for (const [root, label] of [[SRC, 'client/src'], [SHARED, 'shared']] as const) {
      for (const file of walk(root).filter(isSource)) {
        withoutComments(readFileSync(file, 'utf8')).split('\n').forEach((line, i) => {
          if (/\bCursor\b/.test(line)) hits.push(`${label}/${relative(root, file)}:${i + 1}: ${line.trim().slice(0, 120)}`)
        })
      }
    }
    expect(hits).toEqual([])
  })
})
