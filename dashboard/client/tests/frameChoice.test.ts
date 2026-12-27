import { describe, expect, it } from 'vitest'
import { chosenFrame, frameSwap } from '../frameChoice'

describe('chosenFrame', () => {
  it('no value means frame b', () => {
    expect(chosenFrame(undefined)).toBe('b')
    expect(chosenFrame('')).toBe('b')
    expect(chosenFrame('  ')).toBe('b')
  })

  it('a and b are read whatever the case and the spaces', () => {
    expect(chosenFrame('a')).toBe('a')
    expect(chosenFrame('A')).toBe('a')
    expect(chosenFrame(' a ')).toBe('a')
    expect(chosenFrame('B')).toBe('b')
  })

  it('any other value stops with the allowed values', () => {
    for (const bad of ['c', 'frame-a', 'ab']) {
      expect(() => chosenFrame(bad)).toThrow(bad)
      expect(() => chosenFrame(bad)).toThrow('"a"')
      expect(() => chosenFrame(bad)).toThrow('"b"')
    }
  })
})

describe('frameSwap', () => {
  it('only the entry of frame b is swapped', () => {
    expect(frameSwap('/x/src/frame/Frame.tsx', '/x/src', 'a')).toBe('/x/src/frame-a/Frame.tsx')
    expect(frameSwap('/x/src/frame/Frame.tsx', '/x/src', 'b')).toBeNull()
    expect(frameSwap('/x/src/frame/frame.css', '/x/src', 'a')).toBeNull()
    expect(frameSwap('/x/src/home/HomePage.tsx', '/x/src', 'a')).toBeNull()
    expect(frameSwap('/x/src/frame-a/Frame.tsx', '/x/src', 'a')).toBeNull()
    expect(frameSwap('/y/src/frame/Frame.tsx', '/x/src', 'a')).toBeNull()
  })

  it('keeps the query of the id', () => {
    expect(frameSwap('/x/src/frame/Frame.tsx?v=1', '/x/src', 'a')).toBe('/x/src/frame-a/Frame.tsx?v=1')
  })
})
