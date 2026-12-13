import { describe, expect, it } from 'vite-plus/test';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { Timeline } from 'csdm/common/pov';
import { forPlayer, groupItems, viewBounds, roundIndex, placeNames, placeBadges, type Item } from './replay-model';

const timeline: Timeline = {
  checksum: 'test',
  mapName: 'map',
  tickrate: 64,
  tickCount: 2000,
  players: [],
  events: [],
  rounds: [0, 1000].map((startTick, i) => ({
    number: i + 1,
    startTick,
    freezetimeEndTick: startTick + 100,
    endTick: startTick + 950,
    endOfficiallyTick: startTick + 1000,
    winnerSide: TeamNumber.CT,
  })),
};

function item(tick: number): Item {
  return {
    kind: 'kill',
    tick,
    roundNumber: 1,
    index: String(tick),
    player: '1',
    victim: '2',
    name: 'Test',
    x: 0,
    y: 0,
  };
}

describe('POV replay', () => {
  it('keeps zoomed playback within the current round', () => {
    expect(roundIndex(timeline, 999)).toBe(0);
    expect(roundIndex(timeline, 1000)).toBe(1);
    for (const tick of [0, 1, 65, 998, 999, 1000, 1001, 2000]) {
      const { lo, hi, start, end } = viewBounds(timeline, tick, 16, 65);
      expect(lo).toBeGreaterThanOrEqual(start);
      expect(hi).toBeLessThanOrEqual(end);
      expect(tick).toBeGreaterThanOrEqual(lo);
      expect(tick).toBeLessThanOrEqual(hi);
    }
  });
  it('groups close events without losing their order or exact ticks', () => {
    const items = [1, 8, 9, 55, 80, 500, 991, 995].map(item);
    const groups = groupItems(items, 0, 999, 680);
    expect(groups.flatMap((group) => group.items)).toEqual(items);
    expect(groups[0].lane).toBe(0);
    expect(groups[1].lane).toBe(1);
    expect(groups[1].items.map((entry) => entry.tick)).toEqual([8, 9, 55, 80]);
    expect(
      groupItems(items, 6, 9, 680)
        .flatMap((group) => group.items)
        .map((e) => e.tick),
    ).toEqual([8, 9]);
  });
  it('keeps the POV’s deaths and objective events visible', () => {
    expect(forPlayer(item(1), '2')).toBe(true);
    expect(forPlayer(item(1), '3')).toBe(false);
    expect(forPlayer({ ...item(1), kind: 'plant' }, '3')).toBe(true);
  });
  it('separates nearby numbers while preserving the POV and original map coordinates', () => {
    const pov = { x: 500, y: 500, name: 'POV', selected: true };
    const nearby = { x: 502, y: 504, name: 'two', selected: false };
    const distant = { x: 80, y: 60, name: 'three', selected: false };
    const [first, second, third] = placeBadges([pov, nearby, distant]);
    expect(first).toEqual(pov);
    expect(third).toEqual(distant);
    expect(Math.hypot(first.x - second.x, first.y - second.y)).toBeGreaterThan(70);
    expect(nearby.x).toBe(502);
    const [a, b] = placeBadges([nearby, nearby]);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(60);
  });

  it('places crowded player names on separate lines with priority for the POV', () => {
    const labels = placeNames([
      { x: 500, y: 500, name: 'abc', selected: false },
      { x: 500, y: 500, name: 'abc', selected: true },
    ]);
    expect(labels.get(1)?.caption).toBe('abc');
    expect(labels.get(0)?.y).not.toBe(labels.get(1)?.y);
  });
});
