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
