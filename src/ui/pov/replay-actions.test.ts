import { describe, expect, it } from 'vite-plus/test';
import type { Activation, ReplayActions } from 'csdm/common/pov';
import { fireCells, isTurn, indexActions, shotsAt, utilityAt, mapProjection, radarSize } from './replay-actions';

function point(tick: number) {
  return { tick, x: tick, y: 2 * tick, z: 0 };
}

function createIndex(data: Partial<ReplayActions>) {
  return indexActions({ shots: [], flights: [], activations: [], fires: [], ...data }, 64);
}

describe('POV radar', () => {
  it('uses the same projection for all layers and keeps markers legible at different viewport sizes', () => {
    const project = mapProjection({ x: -10, y: 10, size: 4000 });
    expect(project.point({ x: 1990, y: -2990 })).toEqual({ x: 500, y: 750 });
    for (const [width, diameter] of [
      [200, 12],
      [360, 12],
      [500, 13],
      [780, 14],
      [1600, 14],
    ]) {
      const { radius, unit } = radarSize(width);
      expect((radius * 2) / unit).toBeCloseTo(diameter, 6);
    }
  });
  it('uses the newest shot per player and recomputes the short pulse when seeking backwards', () => {
    const index = createIndex({
      shots: [
        { tick: 200, player: 'a' },
        { tick: 205, player: 'b' },
        { tick: 206, player: 'a' },
      ],
    });
    expect(shotsAt(index, 199).size).toBe(0);
    expect(shotsAt(index, 206).get('a')).toBe(0);
    expect(shotsAt(index, 206).get('b')).toBeGreaterThan(0);
    expect(shotsAt(index, 224).size).toBe(0);
    expect([...shotsAt(index, 200)]).toEqual([['a', 0]]);
  });
  it('draws only already sampled positions and coalesces duplicate flash notifications', () => {
    const flash: Activation = { kind: 'flash', id: 'test', ...point(104) };
    const index = createIndex({
      flights: [
        { kind: 'flash', id: flash.id, positions: [100, 101, 102, 103, 104].map(point) },
        { kind: 'flash', id: 'missing', positions: [] },
      ],
      activations: [flash, { ...flash }],
    });
    expect(utilityAt(index, 99).flights).toHaveLength(0);
    expect(utilityAt(index, 102).flights[0].head).toEqual(point(102));
    expect(utilityAt(index, 103).effects).toHaveLength(0);
    expect(utilityAt(index, 104).flights).toHaveLength(0);
    expect(utilityAt(index, 104).effects).toHaveLength(1);
    expect(utilityAt(index, 151).effects).toHaveLength(0);
    expect(utilityAt(index, 101).flights[0].points.every((p) => p.tick <= 101)).toBe(true);
  });
  it('holds the smoke until the disappearance sample without rendering a stationary flight', () => {
    const id = 'smoke-test';
    const index = createIndex({
      flights: [{ kind: 'smoke', id, positions: [17, 18, 19, 20, 1300].map(point) }],
      activations: [{ kind: 'smoke', id, ...point(20) }],
    });
    expect(utilityAt(index, 19).flights[0].head.tick).toBe(19);
    expect(utilityAt(index, 20).effects[0].age).toBe(0);
    expect(utilityAt(index, 130).flights).toHaveLength(0);
    expect(utilityAt(index, 1299).effects[0].remaining).toBe(1 / 64);
    expect(utilityAt(index, 1300).effects).toHaveLength(0);
  });
  it('keeps a stationary item visible until the recorded activation without inventing a long trail', () => {
    const index = createIndex({
      flights: [{ kind: 'smoke', id: 'held', positions: [3, 4, 5, 910].map(point) }],
      activations: [{ kind: 'smoke', id: 'held', ...point(120) }],
    });
    expect(utilityAt(index, 119).flights[0].points).toEqual([point(5)]);
    expect(utilityAt(index, 120).flights).toHaveLength(0);
  });
  it('uses the recorded outline until it is extinguished and tolerates missing action data', () => {
    const points = [0, 0, 6, 0, 6, 3];
    const index = createIndex({
      fires: [
        {
          z: 3,
          convexHulls: [
            { tick: 4, points },
            { tick: 28, points: [] },
          ],
        },
      ],
    });
    expect(utilityAt(index, 3).fires).toHaveLength(0);
    expect(utilityAt(index, 27).fires).toEqual([
      { points, z: 3, age: 23 / 64, remaining: 1 / 64, center: { x: 4, y: 1 } },
    ]);
    expect(utilityAt(index, 28).fires).toHaveLength(0);
    expect(utilityAt(indexActions(undefined, 64), 28)).toEqual({ flights: [], effects: [], fires: [] });
  });

  it('keeps flame origins inside a contour at negative and positive coordinates', () => {
    const hull = [-170, -120, 140, -120, -170, 190];
    const cells = fireCells(hull);
    expect(cells.length).toBeGreaterThan(20);
    for (const { x, y } of cells) {
      expect(x).toBeGreaterThanOrEqual(-170);
      expect(y).toBeGreaterThanOrEqual(-120);
      expect(x + y).toBeLessThanOrEqual(20);
    }
    expect(fireCells(hull)).toEqual(cells);
    expect(fireCells([0, 0, 1, 1, Number.NaN, 3])).toEqual([]);
    expect(fireCells([-1e8, -1e8, 1e8, -1e8, 0, 1e8]).length).toBeLessThanOrEqual(121);
  });
  it('only accents visible, abrupt changes in a sampled path', () => {
    const a = { x: 5, y: 3 },
      b = { x: 9, y: 3 };
    expect(isTurn(a, b, { x: 9, y: 6 })).toBe(true);
    expect(isTurn(a, b, { x: 9, y: 3.2 })).toBe(false);
    expect(isTurn(a, b, { x: 13, y: 4 })).toBe(false);
  });
});
