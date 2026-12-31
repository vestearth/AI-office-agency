import { describe, expect, it } from 'vitest';
import { colorsFrom, cssColor, threeColor } from './officeColors';

const VALUES: Record<string, string> = {
  '--bg': '#010203', '--surface-solid': '#111213', '--surface-raised': '#212223', '--surface-glass': 'rgba(49,50,51,.6)',
  '--rim': 'rgba(65,66,67,.1)', '--rim-strong': 'rgba(81,82,83,.22)', '--text-1': '#f1f2f3', '--text-2': '#d1d2d3', '--text-3': '#a1a2a3',
  '--tone-pick': '#b7a2ff', '--g-you': '#f5b759', '--g-work': '#7cc4ff', '--g-other': '#b0bad8', '--g-hold': '#8d89a3', '--g-quiet': '#ff9483', '--g-close': '#63d6c1',
  '--tool-claude': '#a78bfa', '--tool-codex': '#b6e36a', '--tool-grok': '#ff7ad9', '--font-sans': '"Sans One", serif', '--font-mono': '"Mono One", monospace',
};

describe('office colours', () => {
  it('colorsFrom reads every token and names the one that is missing', () => {
    expect(() => colorsFrom((n) => (n === '--tool-grok' ? '' : '#101010'))).toThrow('--tool-grok');
    const asked: string[] = [];
    const c = colorsFrom((n) => { asked.push(n); return VALUES[n] ?? ''; });
    expect(asked.sort()).toEqual([
      '--bg', '--font-mono', '--font-sans', '--g-close', '--g-hold', '--g-other', '--g-quiet', '--g-work', '--g-you', '--rim', '--rim-strong',
      '--surface-glass', '--surface-raised', '--surface-solid', '--text-1', '--text-2', '--text-3', '--tone-pick', '--tool-claude', '--tool-codex', '--tool-grok',
    ]);
    expect(c.bg).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(c.solid).toEqual({ r: 17, g: 18, b: 19, a: 1 });
    expect(c.raised).toEqual({ r: 33, g: 34, b: 35, a: 1 });
    expect(c.glass).toEqual({ r: 49, g: 50, b: 51, a: 0.6 });
    expect(c.rim).toEqual({ r: 65, g: 66, b: 67, a: 0.1 });
    expect(c.rimStrong).toEqual({ r: 81, g: 82, b: 83, a: 0.22 });
    expect([c.text1.r, c.text2.r, c.text3.r]).toEqual([241, 209, 161]);
    expect(c.pick).toEqual({ r: 183, g: 162, b: 255, a: 1 });
    expect([c.group.you.r, c.group.work.r, c.group.other.r, c.group.close.r, c.group.quiet.r, c.group.hold.r]).toEqual([245, 124, 176, 99, 255, 141]);
    expect([c.tool.claude.r, c.tool.codex.r, c.tool.grok.r]).toEqual([167, 182, 255]);
    expect([c.fontSans, c.fontMono]).toEqual(['"Sans One", serif', '"Mono One", monospace']);
  });

  it('a value that is not a colour, or an empty font, is named too', () => {
    expect(() => colorsFrom((n) => (n === '--rim' ? 'plum' : VALUES[n]))).toThrow('--rim');
    expect(() => colorsFrom((n) => (n === '--font-mono' ? '' : VALUES[n]))).toThrow('--font-mono');
  });

  it('cssColor writes a canvas colour, with its own opacity or a given one', () => {
    expect(cssColor({ r: 1, g: 171, b: 255, a: 1 })).toBe('#01abffff');
    expect(cssColor({ r: 1, g: 171, b: 255, a: 0.2 })).toBe('#01abff33');
    expect(cssColor({ r: 0, g: 0, b: 0, a: 1 }, 0)).toBe('#00000000');
  });

  it('threeColor keeps the screen colour of the token', () => {
    expect(threeColor({ r: 167, g: 139, b: 250, a: 1 }).getHexString()).toBe('a78bfa');
  });
});
