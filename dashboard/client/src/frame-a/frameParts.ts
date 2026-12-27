import type { FrameCount } from '../home/frameContract'

const STRIP_GROUPS: readonly FrameCount['group'][] = ['you', 'work', 'other', 'close']

/** The four counts of the top bar, in the order you, work, other, close; a group missing from `counts` is skipped. */
export function stripCounts(counts: FrameCount[]): FrameCount[] {
  return STRIP_GROUPS.flatMap((group) => counts.filter((c) => c.group === group))
}

/** 'value' when there is a number (zero is one), 'pending' while it loads, 'failed' when the load failed. */
export function countState(count: FrameCount): 'value' | 'pending' | 'failed' {
  if (count.value !== null) return 'value'
  return count.busy ? 'pending' : 'failed'
}
