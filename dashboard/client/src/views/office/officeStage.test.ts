// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfficeModel } from './officeModel';
import type { OfficeView } from './officeState';
import OfficeStage from './OfficeStage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The engine needs WebGL; here it is a stand-in that breaks on demand.
const engine = vi.hoisted(() => ({ update: vi.fn(), dispose: vi.fn(), fail: null as ((error: unknown) => void) | null }));
vi.mock('./scene/officeColors', () => ({ colorsFrom: () => ({}) }));
vi.mock('./stageEngine', () => ({
  createStageEngine: (_host: HTMLElement, _colors: unknown, _act: unknown, fail: (error: unknown) => void) => {
    engine.fail = fail;
    return { update: engine.update, dispose: engine.dispose };
  },
}));

const NO_SCENE = 'เบราว์เซอร์นี้แสดงภาพ 3 มิติไม่ได้ ดูรายการด้านข้างแทน';
const view: OfficeView = { focus: null, selection: null, phoneRoom: null };
const model = (): OfficeModel => ({ rooms: [], tools: [], resting: [] });
let root: Root;
let el: HTMLDivElement;
let warn: ReturnType<typeof vi.spyOn>;
const show = (m: OfficeModel) => act(() => {
  root.render(createElement('main', null, createElement(OfficeStage, { model: m, view, dispatch: () => undefined, only: null }), createElement('aside', null, 'side')));
});
const stage = () => el.querySelector<HTMLElement>('.office-stage');

beforeEach(() => {
  engine.update.mockReset();
  engine.dispose.mockReset();
  engine.fail = null;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => { root.unmount(); });
  el.remove();
  warn.mockRestore();
});

const expectFallback = (cause: Error) => {
  expect(stage()?.dataset.scene).toBe('none');
  expect(stage()?.textContent).toBe(NO_SCENE);
  expect(stage()?.hasAttribute('aria-hidden')).toBe(false);
  expect(el.querySelector('aside')?.textContent).toBe('side');
  expect(engine.dispose).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls).toEqual([['office scene not available', cause]]);
};

describe('a scene that breaks after it started', () => {
  it('stays up while nothing breaks, and is disposed once when the page closes', () => {
    show(model());
    show(model());
    expect(stage()?.dataset.scene).toBe('three');
    expect(engine.update).toHaveBeenCalledTimes(2);
    act(() => { root.render(null); });
    expect(engine.dispose).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('on the first drawing leaves the sentence in the stage and the side panel in place', () => {
    const cause = new Error('first');
    engine.update.mockImplementation(() => { throw cause; });
    show(model());
    expectFallback(cause);
  });

  it('on a data update does the same, and later updates do not reach the engine', () => {
    const cause = new Error('update');
    show(model());
    engine.update.mockImplementation(() => { throw cause; });
    show(model());
    show(model());
    expectFallback(cause);
    expect(engine.update).toHaveBeenCalledTimes(2);
  });

  it('on the rebuild after the fonts load does the same', () => {
    const cause = new Error('fonts');
    show(model());
    act(() => { engine.fail?.(cause); });
    expectFallback(cause);
  });
});
