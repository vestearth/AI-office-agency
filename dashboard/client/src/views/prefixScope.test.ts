import { describe, expect, it } from 'vitest';
import { prefixScope } from './prefixScope';

describe('prefixScope', () => {
  it('names the task ids a product covers', () => {
    expect(prefixScope(['EAR'])).toBe('TASK-EAR-*');
    expect(prefixScope(['AL', 'AX'])).toBe('TASK-AL-*, TASK-AX-*');
    expect(prefixScope(['TASK'])).toBe('TASK-*');
  });
});
