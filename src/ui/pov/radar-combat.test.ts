import { describe, expect, it } from 'vite-plus/test';
import type { ReplayActions, ReplayEvent } from 'csdm/common/pov';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import { blindAt, combatAt, combatIndex } from './radar-combat';

describe('flash visibility', () => {
  const frames = [
    { tick: 10, flashDurationRemaining: 0 },
    { tick: 18, flashDurationRemaining: 0.5 },
    { tick: 34, flashDurationRemaining: 0.25 },
    { tick: 68, flashDurationRemaining: 3.4 },
    { tick: 72, flashDurationRemaining: 0 },
  ];
  it('does not pre-flash or hold the effect on a frozen sample', () => {
    expect(blindAt(frames, 9, 64)).toBe(0);
    expect(blindAt(frames, 17.99, 64)).toBe(0);
    expect(blindAt(frames, 18, 64)).toBeGreaterThan(0);
    expect(blindAt(frames, 34, 64)).toBeLessThan(blindAt(frames, 18, 64));
    expect(blindAt(frames, 50, 64)).toBe(0);
    expect(blindAt(frames, 68, 64)).toBe(1);
    expect(blindAt(frames, 72, 64)).toBe(0);
    expect(blindAt(frames, 26, 64)).toBeCloseTo(blindAt(frames, 22, 32));
  });
  it('ignores missing and invalid samples', () => {
    expect(blindAt([], 10, 64)).toBe(0);
    expect(blindAt(frames, 18, 0)).toBe(0);
    expect(blindAt([{ tick: 18, flashDurationRemaining: NaN }], 18, 64)).toBe(0);
  });
});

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
    expect(lost(39).has('b')).toBe(false);
    expect(lost(49).get('a')).toBe(27);
    expect(lost(50).get('a')).toBe(100);
    expect(lost(88).get('a')).toBe(100);
    expect(lost(97).get('a')).toBeCloseTo(50);
    expect(lost(106).size).toBe(0);
    expect(lost(97).get('a')).toBeCloseTo(50);
    expect(lost(30).get('a')).toBe(27);
  });
  it('holds for 380ms and retracts short segments faster than long ones', () => {
    const damage = [
      { tick: 10, victim: 'a', before: 100, after: 96 },
      { tick: 10, victim: 'b', before: 100, after: 19 },
    ];
    const index = combatIndex({ ...actions, damage }, [], [], 100);
    const lost = (tick: number) => combatAt(index, tick).fadingHealth;
    expect(lost(48).get('a')).toBe(4);
    expect(lost(48).get('b')).toBe(81);
    expect(lost(54).get('a')).toBeLessThan(2);
    expect(lost(54).get('b')).toBeGreaterThan(40.5);
    expect(lost(60).has('a')).toBe(false);
    expect(lost(60).get('b')).toBeGreaterThan(0);
    expect(lost(66).size).toBe(0);
  });
  it('restarts the hold with only the still-visible part of a previous burst', () => {
    const damage = [
      { tick: 10, victim: 'a', before: 100, after: 80 },
      { tick: 33, victim: 'a', before: 80, after: 70 },
      { tick: 52, victim: 'b', before: 100, after: 95 },
      { tick: 78, victim: 'a', before: 70, after: 50 },
    ];
    const index = combatIndex({ ...actions, damage }, [], [], 100);
    const lost = (tick: number) => combatAt(index, tick).fadingHealth;
    const carry = combatAt(combatIndex({ ...actions, damage: damage.slice(0, 3) }, [], [], 100), 78).fadingHealth.get(
      'a',
    )!;
    expect(carry).toBeGreaterThan(0);
    expect(carry).toBeLessThan(30);
    expect(lost(71).get('a')).toBe(30);
    expect(lost(78).get('a')).toBeCloseTo(20 + carry);
    expect(lost(116).get('a')).toBeCloseTo(20 + carry);
    expect(lost(116).has('b')).toBe(false);
    expect(lost(134).size).toBe(0);
    expect(lost(78).get('b')).toBe(5);
    expect(lost(65).get('a')).toBe(30);
  });
  it('collects hits on the same tick without reviving an older fading segment', () => {
    const index = combatIndex(actions, [], [], 64);
    expect(combatAt(index, 12).fadingHealth.get('2')).toBe(45);
    expect(combatAt(index, 15).fadingHealth.get('2')).toBe(55);
    expect(combatAt(index, 35).fadingHealth.get('2')).toBe(55);
    expect(combatAt(index, 48).fadingHealth.get('2')).toBeLessThan(5);
    expect(combatAt(index, 50).fadingHealth.size).toBe(0);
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
