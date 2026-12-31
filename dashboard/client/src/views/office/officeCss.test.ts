import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PHONE_QUERY } from './officePhone';

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
const OFFICE_CSS = read('./office.css');
const HOME_CSS = read('../../home/home.css');
const withoutComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

/** The max-width values of the @media rules of a stylesheet. */
const maxWidths = (css: string): number[] =>
  [...withoutComments(css).matchAll(/@media\s*\(\s*max-width\s*:\s*(\d+)px\s*\)/g)].map((m) => Number(m[1]));

/** The text of a sheet with every @media (prefers-reduced-motion: no-preference) block removed. */
function withoutMotionBlocks(css: string): string {
  const text = withoutComments(css);
  const head = /@media\s*\(\s*prefers-reduced-motion\s*:\s*no-preference\s*\)\s*\{/g;
  let out = '';
  let at = 0;
  for (let m = head.exec(text); m !== null; m = head.exec(text)) {
    let depth = 1;
    let i = head.lastIndex;
    while (i < text.length && depth > 0) { depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0; i++; }
    out += text.slice(at, m.index);
    at = i;
    head.lastIndex = i;
  }
  return out + text.slice(at);
}

describe('office stylesheet', () => {
  it('the phone breakpoint is the one the home page uses', () => {
    const home = maxWidths(HOME_CSS);
    expect(Math.min(...home)).toBe(760);
    expect(maxWidths(OFFICE_CSS)).toContain(760);
    expect(Math.min(...maxWidths(OFFICE_CSS))).toBe(Math.min(...home));
    expect(PHONE_QUERY).toBe('(max-width: 760px)');
  });

  it('office.css moves nothing when motion is reduced', () => {
    expect(withoutMotionBlocks(OFFICE_CSS)).not.toMatch(/(?:^|[;{\s])(?:animation|transition|scroll-behavior)(?:-[a-z-]+)?\s*:/);
  });

  it('the motion stripper removes a block with a nested keyframes rule and nothing else', () => {
    const css = '.a{color:red}@media (prefers-reduced-motion: no-preference){.b{animation:x 1s}@keyframes x{from{opacity:0}to{opacity:1}}.c{transition:none}}.d{margin:0}';
    expect(withoutMotionBlocks(css)).toBe('.a{color:red}.d{margin:0}');
    expect(withoutMotionBlocks('.e{animation:x 1s}')).toMatch(/animation/);
    expect(withoutMotionBlocks('@media (min-width:1px){.f{transition:none}}')).toMatch(/transition/);
    expect(withoutMotionBlocks('.g{scroll-behavior:smooth}')).toMatch(/scroll-behavior/);
  });

  it('the picture of one room hands the finger back to the page', () => {
    const rule = withoutComments(OFFICE_CSS).match(/\.office-stage\[data-pointer="none"\][^{]*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule?.[1]).toMatch(/touch-action:\s*auto/);
    expect(rule?.[1]).toMatch(/cursor:\s*default/);
  });

  it('a task button on the phone is at least 44 px tall', () => {
    const rule = withoutComments(OFFICE_CSS).match(/\.office-phone \.office-task\s*\{([^}]*)\}/);
    expect(rule?.[1]).toMatch(/min-height:\s*44px/);
  });
});
