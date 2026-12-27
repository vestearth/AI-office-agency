import { describe, expect, it } from 'vitest'
import type { FrameCount } from '../home/frameContract'
import { countState, stripCounts } from './frameParts'

const count = (group: FrameCount['group'], over: Partial<FrameCount> = {}): FrameCount => ({
  group, label: group, value: 1, busy: false, sub: '', onSelect: () => {}, ...over,
})

describe('the counts of the top bar', () => {
  it('the strip shows you, work, other and close in that order', () => {
    const six = (['close', 'hold', 'other', 'quiet', 'you', 'work'] as const).map((g) => count(g))
    expect(stripCounts(six).map((c) => c.group)).toEqual(['you', 'work', 'other', 'close'])
  })

  it('a group the base did not send is skipped, not invented', () => {
    expect(stripCounts([count('close'), count('you')]).map((c) => c.group)).toEqual(['you', 'close'])
    expect(stripCounts([])).toEqual([])
  })

  it('a number, a load under way and a failed load are three states', () => {
    expect(countState(count('you', { value: 0 }))).toBe('value')
    expect(countState(count('you', { value: null, busy: true }))).toBe('pending')
    expect(countState(count('you', { value: null, busy: false }))).toBe('failed')
  })
})
