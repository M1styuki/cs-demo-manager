import { describe, expect, it } from 'vite-plus/test';
import type { ReplayActions, ReplayEvent } from 'csdm/common/pov';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import { combatAt, combatIndex } from './radar-combat';

const origin = { x: 1, y: 2, z: 3, yaw: 90 };
const actions: ReplayActions = {
  shots: [
    { tick: 9, player: '1', origin },
    { tick: 12, player: '1', origin, victims: ['2', '3'] },
    { tick: 12, player: '4', origin, victims: ['2'] },
  ],
  damage: [
    { tick: 12, victim: '2', before: 100, after: 80 },
    { tick: 12, victim: '2', before: 80, after: 55 },
    { tick: 15, victim: '2', before: 55, after: 45 },
  ],
  flights: [],
  activations: [],
  fires: [],
};
const track = {
  states: [{ playerSteamId: '2' }],
  movements: [
    { tick: 10, x: 10, y: 1 },
    { tick: 14, x: 20, y: 3 },
  ],
} as PlayerTimeline;
const death = { kind: 'kill', player: '1', victim: '3', tick: 12, x: 55, y: 80 } as ReplayEvent;

describe('time-indexed radar effects', () => {
  it('uses the position at impact, not where a target moves afterwards', () => {
    const data = combatIndex(actions, [track], [death], 64);
    expect(data.traces[0]).toMatchObject({ hit: false });
    expect(data.traces[1].end).toEqual({ x: 15, y: 2 });
    expect(data.traces[2].end).toBe(death);
    expect(data.fatal.has(death)).toBe(true);
    expect(data.traces[3].end).toEqual({ x: 15, y: 2 });
    const other = { ...death, player: '5' };
    const noSample = combatIndex(actions, [], [other], 64);
    expect(noSample.traces[2].end).toBeUndefined();
    expect(noSample.fatal.size).toBe(0);
  });
  it('holds then smoothly removes only the lost HP, using replay time', () => {
    const damage = [
      { tick: 30, victim: 'a', before: 100, after: 73 },
      { tick: 35, victim: 'b', before: 80, after: 80 },
      { tick: 50, victim: 'a', before: 73, after: 0 },
    ];
    const index = combatIndex({ ...actions, damage }, [], [], 100);
    const lost = (tick: number) => combatAt(index, tick).fadingHealth;
    expect(lost(29).size).toBe(0);
    expect(lost(30).get('a')).toBe(27);
    expect(lost(39).get('a')).toBe(27);
    expect(lost(39).has('b')).toBe(false);
    expect(lost(49).get('a')).toBeLessThan(27);
    const firstHit = combatIndex({ ...actions, damage: damage.slice(0, 1) }, [], [], 100);
    expect(lost(50).get('a')).toBeCloseTo(combatAt(firstHit, 50).fadingHealth.get('a')! + 73);
    const during = lost(60).get('a')!;
    expect(during).toBeGreaterThan(73);
    expect(lost(80).get('a')).toBeLessThan(during);
    expect(lost(102).size).toBe(0);
    expect(lost(60).get('a')).toBe(during);
    expect(lost(30).get('a')).toBe(27);
  });
  it('collects hits on the same tick without reviving an older fading segment', () => {
    const index = combatIndex(actions, [], [], 64);
    expect(combatAt(index, 12).fadingHealth.get('2')).toBe(45);
    expect(combatAt(index, 15).fadingHealth.get('2')).toBe(55);
    expect(combatAt(index, 46).fadingHealth.get('2')).toBeLessThan(1);
    expect(combatAt(index, 60).fadingHealth.size).toBe(0);
  });
  it('merges simultaneous changes, fades by replay time and can seek backwards', () => {
    const data = combatIndex(actions, [track], [death], 64);
    expect(combatAt(data, 8).lines).toHaveLength(0);
    expect(combatAt(data, 12).lines.filter((l) => l.trace.hit)).toHaveLength(3);
    expect(combatAt(data, 12).loss.get('2')).toEqual({ tick: 12, before: 100, after: 55, age: 0 });
    expect(combatAt(data, 15).loss.get('2')).toMatchObject({ tick: 15, before: 100, after: 45 });
    expect(combatAt(data, 36).lines).toHaveLength(0);
    expect(combatAt(data, 60).loss.size).toBe(0);
    expect(combatAt(data, 11).loss.size).toBe(0);
    expect(combatAt(data, 11).lines).toHaveLength(1);
  });
});
