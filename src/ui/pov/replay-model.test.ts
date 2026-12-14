import { describe, expect, it } from 'vite-plus/test';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { Timeline } from 'csdm/common/pov';
import {
  forPlayer,
  replayPositionTick,
  deathsAtTick,
  isWorldEvent,
  eventKind,
  groupItems,
  timeScale,
  viewBounds,
  roundIndex,
  roundSections,
  placeNames,
  placeBadges,
  type Item,
} from './replay-model';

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
    expect(groups[0].items.map((entry) => entry.tick)).toEqual([1, 8, 9]);
    expect(groups.at(-1)?.center).toBeLessThanOrEqual(655);
    for (let i = 1; i < groups.length; i++) {
      expect(groups[i].center - groups[i - 1].center).toBeGreaterThanOrEqual(45.99);
    }
    expect(
      groupItems(items, 6, 9, 680)
        .flatMap((group) => group.items)
        .map((e) => e.tick),
    ).toEqual([8, 9]);
  });
  it('keeps tick positions exact even when the captions need separation', () => {
    const marks = groupItems([400, 420, 453].map(item), 0, 1000, 1000);
    expect(marks.map((m) => m.anchor)).toEqual([400, 420, 453]);
    expect(marks[1].center - marks[0].center).toBeCloseTo(46);
    expect(marks[2].center - marks[1].center).toBeCloseTo(46);
    expect(groupItems([item(20), item(20)], 0, 100, 500)[0].items).toHaveLength(2);
  });

  it('keeps separate captions for a busy round when the rail has enough room', () => {
    const entries = [1760, 2208, 2265, 2578, 2761, 2872, 2938, 3143, 4040, 4358].map(item);
    const marks = groupItems(entries, 0, 4487, 1182);
    expect(marks).toHaveLength(entries.length);
    for (const mark of marks) expect(Math.abs(mark.center - mark.anchor)).toBeLessThanOrEqual(38);
    const small = groupItems(entries, 0, 4487, 812);
    expect(small.flatMap((m) => m.items)).toEqual(entries);
    expect(small.length).toBeLessThan(entries.length);
  });

  it('keeps the current round labelled while fitting chapters into a narrow match view', () => {
    const rounds = Array.from({ length: 35 }, (_, i) => ({
      ...timeline.rounds[0],
      number: i + 1,
      startTick: i * 1000,
    }));
    const match = { ...timeline, rounds, tickCount: 35000 };
    const sections = roundSections(match, 0, 35000, 812, 8);
    expect(sections).toHaveLength(35);
    expect(sections[8].show).toBe(true);
    const labels = sections.filter((s) => s.show);
    expect(labels.length).toBeGreaterThan(5);
    for (let i = 1; i < labels.length; i++) expect(labels[i].center - labels[i - 1].center).toBeGreaterThanOrEqual(84);
    const part = roundSections(match, 19050, 21250, 1180, 20);
    expect(part.map((s) => s.round.number)).toEqual([20, 21, 22]);
    expect(part[0].start).toBe(0);
    expect(part.at(-1)?.end).toBe(1180);
  });

  it('uses readable time increments and can see the whole match', () => {
    const { lo, hi } = viewBounds(timeline, 1100, 1, 0, true);
    expect([lo, hi]).toEqual([0, 2000]);
    const scale = timeScale(311, 2311, 64, 860).filter((mark) => mark.label);
    expect(scale[0].label).toBe('00:05');
    expect(scale[1].label).toBe('00:10');
    expect(scale.every((mark) => mark.tick % 64 === 0)).toBe(true);
  });

  it('can show the last recorded location if a round ends one tick after the final movement', () => {
    expect(replayPositionTick(1000, 1000, 999, 64)).toBe(999);
    expect(replayPositionTick(1013, 1000, 1005, 64)).toBe(1005);
    expect(replayPositionTick(985, 1000, 984, 64)).toBe(985);
    expect(replayPositionTick(1000, 1000, 900, 64)).toBe(1000);
    expect(replayPositionTick(1000, 1000, undefined, 64)).toBe(1000);
  });

  it('ignores future eliminations and distinguishes a world death from a player called World', () => {
    const event = { ...item(452), name: 'World', player: '0' };
    expect(isWorldEvent(event)).toBe(true);
    expect(isWorldEvent({ ...event, player: '1' })).toBe(false);
    expect(eventKind(event, '1')).toBe('death');
    expect(deathsAtTick([event], 451).has('2')).toBe(false);
    expect(deathsAtTick([event, item(500)], 452).get('2')).toBe(452);
    expect(deathsAtTick([event, item(500)], 500).get('2')).toBe(500);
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
