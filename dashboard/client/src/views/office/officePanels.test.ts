// @vitest-environment happy-dom
import { act, createElement, useReducer } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HomeGroup, HomeTask } from '../../../../shared/home';
import { buildOffice } from './officeModel';
import { Detail } from './OfficePanels';
import { reduceOffice, type OfficeAction, type OfficeView, type Selection } from './officeState';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (taskId: string, group: HomeGroup): HomeTask => ({
  taskId, shortId: taskId.replace(/^TASK-/, ''), title: `title ${taskId}`, project: 'Alpha', group, rule: 1, reason: { code: 'active' },
  idleDays: 1, unreadable: false, busy: false, answered: null, lastMove: { operator: 'claude', at: '2026-01-02T00:00:00.000Z' },
});
const model = buildOffice({ projects: [{ name: 'Alpha', prefixes: ['AL'], open: 2, listed: true }], tasks: [task('TASK-AL-1', 'you'), task('TASK-AL-2', 'work')] });

let root: Root;
let el: HTMLDivElement;
let send: (action: OfficeAction) => void;
function Page({ selection }: { selection: Selection }) {
  const [view, dispatch] = useReducer((v: OfficeView, a: OfficeAction) => reduceOffice(v, a, model), { focus: 'Alpha', selection, phoneRoom: 'Alpha' });
  send = dispatch;
  return createElement(Detail, { model, view, dispatch, timeZone: 'Asia/Bangkok' });
}
const show = (selection: Selection) => act(() => { root.render(createElement(Page, { selection })); });
/** Enter or Space on a focused button arrives as a click on it. */
const press = (text: string) => {
  const button = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes(text));
  if (!button) throw new Error(`no button ${text}`);
  button.focus();
  act(() => { button.click(); });
  expect(button.isConnected, 'the pressed button is gone').toBe(false);
};
const focused = () => document.activeElement?.id ?? '';

beforeEach(() => {
  el = document.createElement('div');
  document.body.appendChild(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => { root.unmount(); });
  el.remove();
});

describe('where the focus goes when the pressed button goes away', () => {
  it('a task in the room detail hands it to the detail heading', () => {
    show({ kind: 'room', roomKey: 'Alpha' });
    press('AL-1');
    expect(el.querySelector('h3')?.textContent).toBe('AL-1');
    expect(focused()).toBe('office-head-detail');
  });

  it('a task in the robot detail does the same', () => {
    show({ kind: 'robot', tool: 'claude', roomKey: 'Alpha' });
    press('AL-2');
    expect(el.querySelector('h3')?.textContent).toBe('AL-2');
    expect(focused()).toBe('office-head-detail');
  });

  it('the button back to the whole office does the same', () => {
    show({ kind: 'room', roomKey: 'Alpha' });
    press('ดูทั้งออฟฟิศ');
    expect(focused()).toBe('office-head-detail');
  });

  it('the heading is not a stop of the Tab key, and a selection made elsewhere leaves the focus alone', () => {
    show({ kind: 'room', roomKey: 'Alpha' });
    expect(el.querySelector('#office-head-detail')?.getAttribute('tabindex')).toBe('-1');
    act(() => { send({ type: 'robot', tool: 'claude', roomKey: 'Alpha' }); });
    act(() => { send({ type: 'sync' }); });
    expect(document.activeElement).toBe(document.body);
  });
});
