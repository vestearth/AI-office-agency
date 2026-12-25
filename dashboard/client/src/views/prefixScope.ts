/** The task ids a product covers, e.g. `TASK-AL-*, TASK-AX-*`; the no-prefix legacy group is `TASK-*`. */
export function prefixScope(prefixes: string[]): string {
  return prefixes.map((p) => (p === 'TASK' ? 'TASK-*' : `TASK-${p}-*`)).join(', ');
}
