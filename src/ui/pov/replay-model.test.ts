import { describe, expect, it } from 'vite-plus/test';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { Timeline } from 'csdm/common/pov';
import {
  activeObjective,
  forPlayer,
  placeDefuseIcon,
  replayPositionTick,
  deathsAtTick,
  isWorldEvent,
  eventKind,
  clearSelection,
  clusterView,
  laneMarkers,
  liveEventRange,
  zoomAround,
  maximumZoom,
  linearZoom,
  selectionView,
  roundScores,
  timeScale,
  viewBounds,
  roundIndex,
  roundSections,
  roundView,
  roundResult,
  roundWinner,
  teamOrder,
  placeNames,
  playerLayers,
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
  it('keeps the full round order while live events arrive, expire and reappear on seek', () => {
    const events = [10, 30, 40, 50, 50, 65, 1000].map(item);
    expect(liveEventRange([], 0, 64)).toEqual({ first: 0, last: -1 });
    expect(liveEventRange(events, 9, 64)).toEqual({ first: 0, last: -1 });
    expect(liveEventRange(events, 50, 64)).toEqual({ first: 0, last: 4 });
    expect(liveEventRange(events, 65, 64)).toEqual({ first: 1, last: 5 });
    expect(liveEventRange(events, 369, 64)).toEqual({ first: 3, last: 5 });
    expect(liveEventRange(events, 370, 64)).toEqual({ first: 5, last: 5 });
    expect(liveEventRange(events, 385, 64)).toEqual({ first: 6, last: 5 });
    expect(liveEventRange(events, 1000, 64)).toEqual({ first: 6, last: 6 });
    expect(liveEventRange(events, 50, 64)).toEqual({ first: 0, last: 4 });
  });

  it('uses the demo tickrate for the live feed rather than a wall clock', () => {
    expect(liveEventRange([item(100)], 739, 128)).toEqual({ first: 0, last: 0 });
    expect(liveEventRange([item(100)], 740, 128)).toEqual({ first: 1, last: 0 });
  });

  it('clears either or both marks without replacing the chosen POV or mutating the draft', () => {
    for (const [start, end] of [
      [525, 855],
      [0, 900],
      [300, 0],
      [840, 590],
      [0, 0],
    ]) {
      const draft = { player: '4', start, end };
      expect(clearSelection(draft)).toEqual({ player: '4', start: 0, end: 0 });
      expect(draft).toEqual({ player: '4', start, end });
    }
  });
  it('previews only the current player’s eliminations and deaths, preserving timestamps and order', () => {
    const mine = [
      item(25),
      { ...item(29), kind: 'plant' as const },
      { ...item(30), kind: 'defuse' as const },
      { ...item(32), kind: 'explode' as const },
      { ...item(33), player: '2', assister: '1', victim: '3', flashAssist: true },
      { ...item(35), side: TeamNumber.CT, victimSide: TeamNumber.CT },
      { ...item(36), player: '2', victim: '1' },
      { ...item(37), player: '1', victim: '1' },
      { ...item(39), roundNumber: 2 },
    ];
    const score = roundScores(mine, '1');
    expect(score.get(1)).toEqual({
      kills: 1,
      deaths: 2,
      events: [
        { tick: 25, death: false },
        { tick: 36, death: true },
        { tick: 37, death: true },
      ],
    });
    expect(score.get(2)?.events).toEqual([{ tick: 39, death: false }]);
    expect(roundScores(mine, 'other').size).toBe(0);
  });
  it('counts multi-kills by player and round even when watching an opponent', () => {
    const events = [item(1), item(2), { ...item(3), roundNumber: 2 }, { ...item(4), player: '2', victim: '1' }];
    expect(roundScores(events, '1').get(1)?.kills).toBe(2);
    events.push(item(5));
    expect(roundScores(events, '1').get(1)?.kills).toBe(3);
    expect(roundScores(events, '2').get(1)?.kills).toBe(1);
  });
  it('keeps the playhead in the match without clipping the view on a round boundary', () => {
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
  it('keeps every bomb outcome visible even when another player completes the defuse', () => {
    const entries: Item[] = [
      item(0),
      { ...item(2), player: '3', victim: '1' },
      { ...item(4), kind: 'plant', player: '4' },
      { ...item(4), index: 'second', kind: 'explode', player: '0' },
      { ...item(5), kind: 'defuse', player: '4' },
      { ...item(6), player: '3' },
      item(100),
    ];
    const selected = entries.filter((e) => forPlayer(e, '1'));
    for (const width of [850, 1440]) {
      const { markers } = laneMarkers(selected, 0, 100, width, '1');
      expect(markers.map((m) => eventKind(m.item, '1'))).toEqual([
        'kill',
        'death',
        'plant',
        'explode',
        'defuse',
        'kill',
      ]);
      expect(markers.map((m) => m.item.index)).toEqual(['0', '2', '4', 'second', '5', '100']);
      expect(markers.map((m) => m.anchor)).toEqual([0, width * 0.02, width * 0.04, width * 0.04, width * 0.05, width]);
      expect(laneMarkers(entries, 2, 6, width, '1').markers.map((m) => m.item.index)).toEqual([
        '2',
        '4',
        'second',
        '5',
        '6',
      ]);
    }
    expect(roundScores(entries, '1').get(1)).toMatchObject({ kills: 2, deaths: 1 });
  });
  it('anchors a whole cluster to its first actual tick and separates it as pixels become available', () => {
    const entries = [100, 420, 425, 430, 700].map(item);
    const coarse = laneMarkers(entries, 0, 1000, 150, '1');
    expect(coarse.markers.map((m) => m.anchor)).toEqual([15, 63, 105]);
    const bundle = coarse.markers[1].members;
    expect(bundle.map((e) => e.tick)).toEqual([420, 425, 430]);
    const close = clusterView(timeline, bundle, 1000);
    const { lo, hi } = viewBounds(timeline, 420, close.factor, close.center, false);
    const detail = laneMarkers(entries, lo, hi, 1000, '1');
    expect(detail.markers.map((m) => m.item.tick)).toEqual([420, 425, 430]);
    expect(detail.markers.every((m) => m.members.length === 1)).toBe(true);
    expect(laneMarkers(entries, 424, 460, 1000, '1').markers.map((m) => m.item.tick)).toEqual([425, 430]);
  });
  it('lets icons overlap instead of chaining a series of nearby kills into one marker', () => {
    const entries = [100, 140, 180, 220].map(item);
    const dense = laneMarkers(entries, 0, 1000, 100, '1');
    expect(dense.markers.map((m) => [m.anchor, m.members.length])).toEqual([
      [10, 2],
      [18, 2],
    ]);
    const detail = laneMarkers(entries, 0, 1000, 200, '1');
    expect(detail.markers.map((m) => [m.anchor, m.members.length])).toEqual([
      [20, 1],
      [28, 1],
      [36, 1],
      [44, 1],
    ]);
    expect(detail.markers[1]).toMatchObject({ hitLeft: 4, hitRight: 4 });
    const tight = laneMarkers([item(301), item(306)], 0, 1000, 1000, '1');
    expect(tight.markers.map((m) => m.anchor)).toEqual([301, 306]);
  });
  it('never merges across rounds or swallows a death interleaved with kills', () => {
    const a = item(999);
    const b = { ...item(1000), roundNumber: 2 };
    const c = { ...item(1000), roundNumber: 2, player: '2', victim: '1', index: 'death' };
    const d = { ...item(1001), roundNumber: 2 };
    const { markers } = laneMarkers([a, b, c, d], 0, 2000, 900, '1');
    expect(markers.map((m) => [m.kind, m.members.map((e) => e.index)])).toEqual([
      ['kill', ['999']],
      ['kill', ['1000', '1001']],
      ['death', ['death']],
    ]);
    expect(markers.map((m) => m.anchor)).toEqual([999 * 0.45, 450, 450]);
    expect(markers[0].hitRight).toBeCloseTo(0.225);
    expect(markers[1].hitLeft).toBeCloseTo(0.225);
    expect(
      laneMarkers([a, b, c, d], 990, 1010, 900, '1').markers.every(
        (m) => m.hitLeft === undefined && m.hitRight === undefined,
      ),
    ).toBe(true);
  });
  it('keeps adjacent rounds anchored and only splits the overlapping hit targets', () => {
    const entries = [item(200), { ...item(213), roundNumber: 2 }, { ...item(213), roundNumber: 2, index: 'second' }];
    const { markers } = laneMarkers(entries, 0, 1000, 1000, '1');
    expect(markers.map((m) => m.anchor)).toEqual([200, 213]);
    expect(markers[1]).toMatchObject({ hitLeft: 6.5 });
    expect(markers[1].members).toHaveLength(2);
    const detail = laneMarkers(entries, 0, 1000, 3000, '1');
    expect(detail.markers[1].hitLeft).toBeUndefined();
    expect(detail.markers[1].members).toHaveLength(2);
  });

  it('keeps icons and counts inside their lanes, with deeper lanes on taller screens', () => {
    const entries = [item(0), item(1)];
    for (const height of [580, 640, 768, 829, 900, 1080, 1440]) {
      const full = laneMarkers(entries, 0, 1000, 1588, '1', height);
      const close = laneMarkers(entries, 0, 10, 1588, '1', height);
      expect(full.railY).toBe(close.railY);
      expect(full.height).toBe(close.height);
      expect(full.laneY.kill).toBeGreaterThanOrEqual(21);
      expect(full.laneY.kill).toBeLessThan(full.railY);
      expect(full.laneY.objective).toBeGreaterThan(full.railY);
      expect(full.laneY.death - full.laneY.objective).toBeGreaterThanOrEqual(13);
      expect(full.laneY.death + 9).toBeLessThan(full.railY * 2);
      expect(full.height - full.railY * 2).toBeGreaterThanOrEqual(22);
    }
    const compact = laneMarkers(entries, 0, 1000, 900, '1', 580);
    const tall = laneMarkers(entries, 0, 1000, 900, '1', 1080);
    expect(tall.railY).toBeGreaterThan(compact.railY);
  });
  it('keeps nearby explosives and deaths individually clickable without moving their timestamps', () => {
    const frag = item(100);
    const explosion: Item = { ...item(300), player: '0', kind: 'explode' };
    const death: Item = { ...item(307), player: '4', victim: '1' };
    const { markers } = laneMarkers([frag, explosion, death], 0, 1000, 1000, '1');
    expect(markers.map((m) => [m.lane, m.anchor])).toEqual([
      ['kill', 100],
      ['objective', 300],
      ['death', 307],
    ]);
    const nextDeath = { ...death, tick: 319, roundNumber: 2, index: 'second-death' };
    const consecutive = laneMarkers([death, nextDeath], 0, 1000, 1000, '1');
    expect(consecutive.markers.map((m) => [m.item.index, m.lane])).toEqual([
      [death.index, 'death'],
      [nextDeath.index, 'death'],
    ]);
    expect(consecutive.markers[0].hitRight).toBe(6);
    expect(consecutive.markers[1].hitLeft).toBe(6);
    const plant: Item = { ...item(308), kind: 'plant' };
    const adjacent = laneMarkers([death, plant], 0, 1000, 1000, '1');
    expect(adjacent.markers.map((m) => m.lane)).toEqual(['death', 'objective']);
    const detailed = laneMarkers([death, plant], 300, 320, 1000, '1');
    expect(detailed.markers.map((m) => m.lane)).toEqual(['death', 'objective']);
  });
  it('keeps both targets reachable when a plant and death land in less than one pixel', () => {
    const plant: Item = { ...item(21502), kind: 'plant', player: '3' };
    const death: Item = { ...item(21545), player: '4', victim: '1' };
    const { markers, laneY } = laneMarkers([plant, death], 0, 215424, 2245, '1');
    expect(markers[1].anchor - markers[0].anchor).toBeLessThan(1);
    expect(markers.map((m) => m.item)).toEqual([plant, death]);
    expect(markers[0].hitRight).toBeUndefined();
    expect(markers[1].hitLeft).toBeUndefined();
    expect(laneY[markers[0].lane]).toBeLessThan(laneY[markers[1].lane]);
  });
  it('hides all objective symbols together and restores their exact ticks on zoom', () => {
    const death: Item = { ...item(300), player: '4', victim: '1' };
    const defuse: Item = { ...item(310), kind: 'defuse', player: '3' };
    const plant: Item = { ...item(80), kind: 'plant' };
    const explode: Item = { ...item(900), kind: 'explode', roundNumber: 2 };
    const entries = [plant, item(170), item(175), death, defuse, explode];
    const dense = laneMarkers(entries, 0, 1000, 100, '1');
    expect(dense.compact).toBe(true);
    expect(dense.markers.map((m) => [m.kind, m.lane, m.anchor])).toEqual([
      ['kill', 'kill', 17],
      ['death', 'death', 30],
    ]);
    const wide = laneMarkers(entries, 0, 1000, 1000, '1');
    expect(wide.markers.filter((m) => m.kind !== 'kill' && m.kind !== 'death').map((m) => m.item)).toEqual([
      plant,
      defuse,
      explode,
    ]);
    const crowded = laneMarkers([item(299), death, defuse], 0, 1000, 300, '1');
    expect(crowded.markers[2]).toMatchObject({ item: defuse, lane: 'objective', anchor: 93 });
    const detail = laneMarkers(entries, 290, 330, 100, '1');
    expect(detail.markers.map((m) => [m.kind, m.lane, m.anchor])).toEqual([
      ['death', 'death', 25],
      ['defuse', 'objective', 50],
    ]);
  });
  it('replaces the planted bomb with a brief defuse, including on rewind', () => {
    const plant: Item = { ...item(20), kind: 'plant' };
    const defuse: Item = { ...item(900), kind: 'defuse' };
    const events = [plant, item(60), defuse, item(910)];
    expect(activeObjective(events, 19, 64)).toBeUndefined();
    expect(activeObjective(events, 900, 64)).toBe(defuse);
    expect(activeObjective(events, 1002, 64)).toBe(defuse);
    expect(activeObjective(events, 1003, 64)).toBeUndefined();
    expect(activeObjective(events, 899, 64)).toBe(plant);
    const blast: Item = { ...defuse, kind: 'explode' };
    expect(activeObjective([plant, blast], 910, 128)).toBe(blast);
    expect(activeObjective([plant, blast], 1105, 128)).toBeUndefined();
  });
  it('clears player badges and the map edges when the kit is at the defuser’s feet', () => {
    const site = { x: 20, y: 40 };
    expect(placeDefuseIcon(site, [], 16, 2)).toBe(site);
    const badges = [site, { x: 64, y: 40 }];
    const icon = placeDefuseIcon(site, badges, 16, 2);
    expect(icon.x).toBeGreaterThanOrEqual(22);
    expect(icon.y).toBeGreaterThanOrEqual(22);
    for (const b of badges) expect(Math.hypot(icon.x - b.x, icon.y - b.y)).toBeGreaterThanOrEqual(38);
  });
  it('suppresses plants and explosions when crowded but restores them when zooming in', () => {
    const entries: Item[] = Array.from({ length: 60 }, (_, i) => ({
      ...item(i * 32),
      roundNumber: 1 + Math.floor(i / 3),
    }));
    const plant: Item = { ...item(23), kind: 'plant', player: '3' };
    const blast: Item = { ...item(94), kind: 'explode', player: '0' };
    const all = [...entries, plant, blast].toSorted((a, b) => a.tick - b.tick);
    const dense = laneMarkers(all, 0, 2000, 1000, '1');
    expect(dense.compact).toBe(true);
    expect(dense.markers.every((m) => m.kind === 'kill')).toBe(true);
    expect(dense.markers.flatMap((m) => m.members)).toEqual(entries);
    const close = laneMarkers(all, 0, 110, 1000, '1');
    expect(close.compact).toBe(false);
    expect(close.markers.map((m) => m.kind)).toEqual(['kill', 'plant', 'kill', 'kill', 'explode', 'kill']);
    expect(dense.height).toBe(close.height);
    expect(laneMarkers(all, 0, 2000, 3780, '1').markers.map((m) => m.item)).toContain(plant);
  });
  it('keeps every timestamp accessible, including simultaneous kills, at arbitrary densities', () => {
    for (const width of [810, 1182, 1920]) {
      for (const count of [0, 1, 12, 75, 280, 413]) {
        const entries = Array.from({ length: count }, (_, i) => ({
          ...item(Math.floor(i / 4) * 8),
          index: String(i),
          roundNumber: 1 + Math.floor(i / 5),
        }));
        const { markers } = laneMarkers(entries, 0, 1000, width, '1');
        expect(markers.flatMap((m) => m.members)).toEqual(entries);
        for (const m of markers) {
          expect(m.anchor).toBeCloseTo((m.item.tick * width) / 1000);
          expect(m.members.every((e) => e.roundNumber === m.item.roundNumber)).toBe(true);
        }
      }
    }
    const same = [item(0), { ...item(0), index: 'double' }];
    const frame = clusterView(timeline, same, 810);
    expect(Number.isFinite(frame.factor)).toBe(true);
    expect(laneMarkers(same, 0, 32, 810, '1').markers[0].members).toEqual(same);
  });
  it('changes pixels per second linearly, including fractional wheel input and direction reversals', () => {
    let scale = 1;
    const pixelsPerSecond = [];
    for (let i = 0; i <= 8; i++) {
      pixelsPerSecond.push((scale * 1200) / 60);
      scale = linearZoom(scale, 1, 80);
    }
    expect(pixelsPerSecond).toEqual([20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(linearZoom(3.25, -0.5, 8)).toBe(3);
    expect(linearZoom(1, -1, 8)).toBe(1);
    expect(linearZoom(40, 1, 16)).toBe(16);
    expect(linearZoom(linearZoom(1, 0.25, 10), 0.75, 10)).toBe(linearZoom(1, 1, 10));
  });
  it('fits a clip with space around its edges and leaves out selections from other rounds', () => {
    expect(selectionView(0, 1000, 1500, 1600, 64)).toBeUndefined();
    expect(selectionView(0, 1000, 250, 250, 64)).toBeUndefined();
    const view = selectionView(0, 2000, 900, 1100, 64)!;
    expect(view.center).toBe(1000);
    const range = viewBounds(timeline, 0, view.factor, view.center, false);
    expect(range.lo).toBeLessThan(900);
    expect(range.hi).toBeGreaterThan(1100);
    expect(selectionView(0, 2000, -100, 3000, 64)?.factor).toBe(1);
  });
  it('keeps a fixed timestamp under the pointer throughout a precision scroll', () => {
    for (const at of [0.1, 0.5, 0.73]) {
      let view = viewBounds(timeline, 0, 1, 0);
      const target = view.hi * at;
      for (let i = 1; i <= 96; i++) {
        const factor = 1 + i / 16;
        const anchor = view.lo + (view.hi - view.lo) * at;
        const center = zoomAround(view, factor, anchor, at);
        view = viewBounds(timeline, 0, factor, center, false);
        expect(view.lo + (view.hi - view.lo) * at).toBeCloseTo(target, 8);
      }
    }
  });
  it('keeps the pointer at the same time during zoom and allows browsing away from playback', () => {
    for (const ratio of [0.36, 0.73]) {
      const first = viewBounds(timeline, 20, 1, 0);
      const anchor = first.hi * ratio;
      const center = zoomAround(first, 8, anchor);
      const view = viewBounds(timeline, 20, 8, center, false);
      expect(Math.abs((anchor - view.lo) / (view.hi - view.lo) - ratio)).toBeLessThan(0.005);
      expect(view.lo).toBeGreaterThan(20);
      expect(viewBounds(timeline, 21, 8, center).lo).toBeLessThanOrEqual(21);
      expect(zoomAround(view, 1, anchor)).toBe(first.hi / 2);
    }
    expect(maximumZoom(8, 64)).toBe(1);
    expect(maximumZoom(1024, 64)).toBe(32);
    const whole = viewBounds(timeline, 0, 1, 0, true);
    const center = zoomAround(whole, 2 ** 1.25, 1100, 0.375);
    const { lo, hi } = viewBounds(timeline, 0, 2 ** 1.25, center, false);
    expect(Math.abs(lo + (hi - lo) * 0.375 - 1100)).toBeLessThanOrEqual(0.5);
  });

  it('keeps the current round labelled while fitting chapters into a narrow match view', () => {
    const rounds = Array.from({ length: 35 }, (_, i) => ({
      ...timeline.rounds[0],
      number: i + 1,
      startTick: i * 1000,
    }));
    const match = { ...timeline, rounds, tickCount: 35000 };
    const sections = roundSections(match, 0, 35000, 812);
    expect(sections).toHaveLength(35);
    const labels = sections;
    for (let i = 1; i < labels.length; i++) expect(labels[i].center - labels[i - 1].center).toBeGreaterThanOrEqual(22);
    const part = roundSections(match, 19050, 21250, 1180);
    expect(part.map((s) => s.round.number)).toEqual([20, 21, 22]);

    expect(part[0].start).toBe(0);
    expect(part.at(-1)?.end).toBe(1180);
  });

  it('keeps the number over its own interval after a run of short rounds', () => {
    const durations = [
      17, 15, 19, 14, 26, 32, 20, 29, 20, 21, 36, 25, 19, 13, 19, 31, 14, 18, 25, 22, 16, 31, 31, 35, 25, 31, 12, 22,
      15, 18, 26, 28, 30, 28, 30,
    ];
    let tickCount = 0;
    const rounds = durations.map((duration, i) => {
      const startTick = tickCount;
      tickCount += duration * 100;
      return { ...timeline.rounds[0], number: i + 1, startTick };
    });
    for (const width of [813, 903, 1052, 1188, 1890]) {
      const labels = roundSections({ ...timeline, tickCount, rounds }, 0, tickCount, width);
      expect(labels).toHaveLength(rounds.length);
      for (const [i, label] of labels.entries()) {
        expect(label.row).toBe(0);
        expect(label.start).toBeCloseTo((rounds[i].startTick * width) / tickCount);
        expect(label.end).toBeCloseTo(((rounds[i + 1]?.startTick ?? tickCount) * width) / tickCount);
        expect(Math.abs(label.center - (label.start + label.end) / 2)).toBeLessThan(2);
        expect(label.labelEnd - label.labelStart).toBeGreaterThanOrEqual(16.99);
        expect(label.labelStart).toBeCloseTo(labels[i - 1]?.labelEnd ?? 0);
      }
    }
  });

  it('keeps a single row while panning a clipped round past a short round', () => {
    const rounds = [0, 1000, 1140, 2800, 9000, 9140].map((startTick, i) => ({
      ...timeline.rounds[0],
      number: i + 1,
      startTick,
    }));
    for (const lo of [0, 900, 998, 999, 1000, 1001, 1141, 1300, 1999]) {
      const labels = roundSections({ ...timeline, rounds, tickCount: 10000 }, lo, lo + 8000, 813);
      expect(labels.every(({ row }) => row === 0)).toBe(true);
      expect(labels[0].start).toBe(0);
      expect(labels.at(-1)?.end).toBe(813);
    }
  });

  it('frames a round with its neighbours on the same continuous rail', () => {
    const view = roundView(timeline, 1)!;
    const { lo, hi } = viewBounds(timeline, 1100, view.factor, view.center);
    expect(lo).toBeLessThan(1000);
    expect(hi).toBe(2000);
    expect(roundSections(timeline, lo, hi, 1030)).toHaveLength(2);
    const crossing = viewBounds(timeline, 1000, 10, 1000);
    expect([crossing.lo, crossing.hi]).toEqual([900, 1100]);
    expect(roundView(timeline, -1)).toBeUndefined();
  });

  it('keeps all numbers clickable through short rounds and overtime, including a sliver on either edge', () => {
    for (const count of [18, 35, 48, 72]) {
      const rounds = Array.from({ length: count }, (_, i) => ({
        ...timeline.rounds[0],
        number: i + 1,
        startTick: Math.floor(i / 3) * 1000 + (i % 3) * 11,
      }));
      const match = { ...timeline, rounds, tickCount: Math.ceil(count / 3) * 1000 };
      for (const width of [710, 813, 1200, 2500]) {
        const labels = roundSections(match, 0, match.tickCount, width);
        expect(labels.map((s) => s.round.number)).toEqual(rounds.map((r) => r.number));
        for (const [i, s] of labels.entries()) {
          expect(s.labelEnd - s.labelStart).toBeGreaterThanOrEqual(20.99);
          expect(s.labelStart).toBeGreaterThanOrEqual(-0.001);
          expect(s.labelEnd).toBeLessThanOrEqual(width + 0.001);
          expect(labels.slice(0, i).every((o) => o.row !== s.row || o.labelEnd <= s.labelStart + 0.001)).toBe(true);
        }
      }
    }
  });

  it('scores the same round differently for players on opposite sides, including after a side swap', () => {
    const first = { ...timeline.rounds[0], playerSides: { a: TeamNumber.CT, b: TeamNumber.T } };
    expect(roundResult(first, 'a')).toBe('won');
    expect(roundResult(first, 'b')).toBe('lost');
    expect(roundResult({ ...first, playerSides: { a: TeamNumber.T } }, 'a')).toBe('lost');
    expect(roundResult(first, 'c')).toBe('unknown');
    expect(roundResult({ ...first, winnerSide: TeamNumber.UNASSIGNED }, 'a')).toBe('unknown');
  });

  it('keeps the winning emblem independent from the selected player and the side swap', () => {
    const first = { ...timeline.rounds[0], playerSides: { a: TeamNumber.CT } };
    const swapped = { ...first, number: 13, playerSides: { a: TeamNumber.T } };
    const overtime = { ...swapped, number: 25, winnerSide: TeamNumber.T };
    expect([first, swapped, overtime].map(roundWinner)).toEqual(['ct', 'ct', 't']);
    expect([first, swapped, overtime].map((r) => roundResult(r, 'a'))).toEqual(['won', 'lost', 'won']);
    expect(roundWinner({ ...overtime, playerSides: undefined })).toBe('t');
    expect(roundWinner({ ...first, winnerSide: TeamNumber.UNASSIGNED })).toBeUndefined();
  });

  it('keeps teammates on top through side changes, regardless of the clip POV', () => {
    const { CT, T } = TeamNumber;
    const rosters = [
      { home: CT, ally: CT, opponent: T },
      { home: T, ally: T, opponent: CT },
      { home: CT, ally: CT, opponent: T },
    ];
    for (const playerSides of rosters) {
      const order = teamOrder(playerSides.home);
      expect(order).toEqual([playerSides.ally, playerSides.opponent]);
      for (const winnerSide of [CT, T]) {
        const round = { ...timeline.rounds[0], winnerSide, playerSides };
        expect(order[roundResult(round, 'home') === 'won' ? 0 : 1]).toBe(winnerSide);
      }
    }
    expect(teamOrder()).toEqual([CT, T]);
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
  it('paints hovered and POV players last without shifting overlapping positions or reordering the replay', () => {
    const pov = { playerSteamId: '1', x: 500, y: 500 };
    const nearby = { playerSteamId: '2', x: 502, y: 504 };
    const stacked = { playerSteamId: '3', x: 500, y: 500 };
    const original = [pov, nearby, stacked];
    expect(playerLayers(original, '1', '')).toEqual([nearby, stacked, pov]);
    expect(playerLayers(original, '1', '2')).toEqual([stacked, pov, nearby]);
    expect(playerLayers(original, '1', '3')).toEqual([nearby, pov, stacked]);
    expect(original).toEqual([pov, nearby, stacked]);
    expect(original.map(({ x, y }) => [x, y])).toEqual([
      [500, 500],
      [502, 504],
      [500, 500],
    ]);
  });

  it('keeps labels clear of nearby effects and strips invisible padding', () => {
    const points = [{ x: 500, y: 500, name: '  Player\u200b  ', selected: true }];
    const text = placeNames(points, 20, 22, [{ x: 500, y: 452 }]).get(0);
    expect(text?.caption).toBe('Player');
    expect(text?.y).toBeGreaterThan(0);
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
