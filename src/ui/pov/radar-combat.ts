import type { ReplayActions, ReplayDamage, ReplayShot, ReplayEvent } from 'csdm/common/pov';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import { findLastIndexAtOrBeforeTick } from 'csdm/common/array/find-last-index-at-or-before-tick';

type Point = { x: number; y: number };
type Trace = { tick: number; player: string; origin: NonNullable<ReplayShot['origin']>; hit: boolean; end?: Point };

function location(track: PlayerTimeline | undefined, tick: number, rate: number) {
  if (!track) return;
  const { movements } = track;
  const at = findLastIndexAtOrBeforeTick(movements, tick);
  const prev = movements[at];
  if (!prev || tick - prev.tick > rate / 4) return;
  const next = movements[at + 1];
  if (!next || prev.tick === tick || next.tick - prev.tick > rate / 4 || next.tick <= prev.tick)
    return { x: prev.x, y: prev.y };
  const t = (tick - prev.tick) / (next.tick - prev.tick);
  return { x: prev.x + t * (next.x - prev.x), y: prev.y + t * (next.y - prev.y) };
}

// The shot and its targets stay at their positions at the instant of the event.
// A missing sample may omit an endpoint but never fabricates one.
export function combatIndex(
  actions: ReplayActions | undefined,
  tracks: PlayerTimeline[] | undefined,
  events: ReplayEvent[],
  rate: number,
) {
  const players = new Map(tracks?.map((p) => [p.states[0]?.playerSteamId, p]));
  const traces: Trace[] = [];
  const fatal = new Set<ReplayEvent>();
  for (const shot of actions?.shots ?? []) {
    const { origin, player, tick, victims } = shot;
    if (!origin || ![origin.x, origin.y, origin.z, origin.yaw].every(Number.isFinite)) continue;
    if (!victims?.length) {
      traces.push({ tick, player, origin, hit: false });
      continue;
    }
    for (const victim of victims) {
      const kill = events.find(
        (e) => e.kind === 'kill' && e.victim === victim && e.player === player && e.tick === tick,
      );
      if (kill) fatal.add(kill);
      const end = kill ?? location(players.get(victim), tick, rate);
      traces.push({ tick, player, origin, hit: true, end });
    }
  }
  return { traces, fatal, rate, damage: actions?.damage ?? [] };
}

type Index = ReturnType<typeof combatIndex>;
export type Loss = Pick<ReplayDamage, 'before' | 'after' | 'tick'> & { age: number };

const damageHold = 0.09;
const damageFade = 0.43;

export function combatAt(index: Index, tick: number) {
  const { rate, traces, damage } = index;
  const lines: { trace: Trace; age: number }[] = [];
  const last = new Map<string, number>();
  for (let i = findLastIndexAtOrBeforeTick(traces, tick); i >= 0; i--) {
    const trace = traces[i];
    const age = (tick - trace.tick) / rate;
    if (age >= 0.32) break;
    if (!trace.hit && age >= 0.16) continue;
    // Keep a short burst readable while retaining simultaneous hits.
    const key = trace.player + (trace.hit ? '+' : '-');
    const newer = last.get(key);
    if (newer !== undefined && newer !== trace.tick) continue;
    last.set(key, trace.tick);
    lines.push({ trace, age: age / (trace.hit ? 0.32 : 0.16) });
  }
  const loss = new Map<string, Loss>();
  const fadingHealth = new Map<string, number>();
  for (let i = findLastIndexAtOrBeforeTick(damage, tick); i >= 0; i--) {
    const event = damage[i];
    const age = (tick - event.tick) / rate;
    if (age >= damageHold + damageFade) break;
    const { victim, before, after } = event;
    // Each hit holds its own lost portion briefly, then shrinks on demo time.
    // Summing the remaining widths keeps successive hits continuous on seek or pause.
    if (after < before) {
      const amount = Math.max(0, Math.min(100, before) - Math.max(0, after));
      const t = Math.max(0, (age - damageHold) / damageFade);
      const remaining = amount * (1 - t) ** 2 * (1 + 2 * t);
      fadingHealth.set(victim, (fadingHealth.get(victim) ?? 0) + remaining);
    }
    const latest = loss.get(victim);
    if (!latest) loss.set(victim, { before, after, tick: event.tick, age });
    else if (latest.tick === event.tick) {
      latest.before = Math.max(before, latest.before);
      latest.after = Math.min(after, latest.after);
    } else if (age < 0.26) latest.before = Math.max(before, latest.before);
  }
  return { lines, loss, fadingHealth, fatal: index.fatal };
}

export type CombatFrame = ReturnType<typeof combatAt>;
