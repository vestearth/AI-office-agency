import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MOVE_MS, boxBetween, progress, robotStarts } from './motion';

const at = (x: number, z = 0) => new THREE.Vector3(x, 0, z);

describe('office moves', () => {
  it('a move takes at most 400 ms, starts at 0, ends at 1 and never goes back', () => {
    expect(MOVE_MS).toBeLessThanOrEqual(400);
    expect([progress(-5), progress(0), progress(400), progress(9000)]).toEqual([0, 0, 1, 1]);
    const steps = [0, 50, 100, 150, 200, 250, 300, 350, 400].map(progress);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('the framed box lies between its two ends, and the end is exact even from an empty box', () => {
    const from = new THREE.Box3(at(0), at(10));
    const to = new THREE.Box3(at(4), at(30));
    const half = boxBetween(from, to, 0.5);
    expect([half.min.x, half.max.x]).toEqual([2, 20]);
    expect(boxBetween(from, to, 0).equals(from)).toBe(true);
    const end = boxBetween(new THREE.Box3(), to, 1);
    expect([end.min.x, end.max.x]).toEqual([4, 30]);
  });

  it('a robot whose place changed in the same room starts from where it stood; one that did not move is left out', () => {
    const starts = robotStarts(new Map([['robot:claude:Alpha', at(1)], ['robot:grok:Alpha', at(4)]]), new Map([['robot:claude:Alpha', at(3)], ['robot:grok:Alpha', at(4)]]));
    expect([...starts].map(([id, p]) => [id, p.x])).toEqual([['robot:claude:Alpha', 1]]);
  });

  it('a robot that left one place for another comes from the place it left', () => {
    const starts = robotStarts(new Map([['robot:codex:rest', at(0, 5)]]), new Map([['robot:codex:Alpha', at(3)]]));
    expect([...starts].map(([id, p]) => [id, p.x, p.z])).toEqual([['robot:codex:Alpha', 0, 5]]);
  });

  it('a new robot of a tool that kept its other places, or that left two, just appears', () => {
    expect(robotStarts(new Map([['robot:codex:Alpha', at(1)]]), new Map([['robot:codex:Alpha', at(1)], ['robot:codex:Beta', at(2)]])).size).toBe(0);
    expect(robotStarts(new Map([['robot:codex:Alpha', at(1)], ['robot:codex:Beta', at(2)]]), new Map([['robot:codex:Gamma', at(3)]])).size).toBe(0);
    expect(robotStarts(new Map(), new Map([['robot:codex:Gamma', at(3)]])).size).toBe(0);
  });
});
