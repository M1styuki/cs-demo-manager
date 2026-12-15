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

// The samples include the first tick of each flash. Looking ahead to the
// next sample would start the effect before the event, especially on seeks.
export function blindAt(
  movements: Pick<PlayerTimeline['movements'][number], 'tick' | 'flashDurationRemaining'>[],
  tick: number,
  rate: number,
) {
  const sample = movements[findLastIndexAtOrBeforeTick(movements, tick)];
  if (!sample || !(rate > 0)) return 0;
  const remaining = sample.flashDurationRemaining - (tick - sample.tick) / rate;
  if (!Number.isFinite(remaining) || remaining <= 0) return 0;
  // A short glancing flash should still be legible, but never look like a full one.
  return Math.min(1, Math.sqrt(remaining / 1.2));
}

const damageHold = 0.38;
const damageFade = 0.18;

function remainingLoss(amount: number, age: number) {
  // Small changes need less travel time. Leave the edge still before it
  // accelerates, and brake only near the new health boundary.
  const duration = damageFade * (0.55 + 0.45 * Math.sqrt(amount / 100));
  const t = Math.min(1, Math.max(0, (age - damageHold) / duration));
  return amount * (1 - t) ** 2 * (1 + 2 * t);
}

// A burst leaves one stationary trailing edge until the last hit. If the next
// hit interrupts a fade, carry only the portion that was still visible.
function indexDamage(events: ReplayDamage[], rate: number) {
  const recent = new Map<string, { tick: number; amount: number }>();
  return events.map((event) => {
    const { before, after, tick, victim } = event;
    const hit = Math.min(100, before) - Math.max(0, after);
    if (hit <= 0) return { ...event, amount: 0 };
    const previous = recent.get(victim);
    const carry = previous ? remainingLoss(previous.amount, (tick - previous.tick) / rate) : 0;
    const amount = Math.min(100 - Math.max(0, after), hit + carry);
    recent.set(victim, { tick, amount });
    return { ...event, amount };
  });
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
  return { traces, fatal, rate, damage: indexDamage(actions?.damage ?? [], rate) };
}

type Index = ReturnType<typeof combatIndex>;
export type Loss = Pick<ReplayDamage, 'before' | 'after' | 'tick'> & { age: number };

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
    if (event.amount <= 0) continue;
    const latest = loss.get(victim);
    if (!latest) {
      const remaining = remainingLoss(event.amount, age);
      if (remaining > 0) fadingHealth.set(victim, remaining);
      loss.set(victim, { before, after, tick: event.tick, age });
    } else if (latest.tick === event.tick) {
      latest.before = Math.max(before, latest.before);
      latest.after = Math.min(after, latest.after);
    } else if (age < 0.26) latest.before = Math.max(before, latest.before);
  }
  return { lines, loss, fadingHealth, fatal: index.fatal };
}

export type CombatFrame = ReturnType<typeof combatAt>;
