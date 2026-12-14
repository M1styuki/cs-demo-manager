import { findLastIndexAtOrBeforeTick } from 'csdm/common/array/find-last-index-at-or-before-tick';
import type { ReplayActions, Activation } from 'csdm/common/pov';
import type { TimelinePosition } from 'csdm/common/types/timeline-position';

export type MapBounds = { x: number; y: number; size: number };
export function mapProjection(bounds: MapBounds) {
  const scale = 1000 / bounds.size;
  const x = (v: number) => (v - bounds.x) * scale;
  const y = (v: number) => (bounds.y - v) * scale;
  const point = (p: { x: number; y: number }) => ({ x: x(p.x), y: y(p.y) });
  return { x, y, point, scale };
}
export type Projection = ReturnType<typeof mapProjection>;

export function radarSize(width: number) {
  const unit = 1000 / Math.max(1, width);
  const diameter = Math.max(12, Math.min(18, width * 0.035));
  return { unit, radius: (diameter * unit) / 2, fontSize: Math.max(10.5, Math.min(13, width * 0.026)) * unit };
}

export function indexActions(actions: ReplayActions | undefined, rate: number) {
  const moments = new Map<string, Activation>();
  for (const e of actions?.activations ?? []) {
    // Some demos log two flash events at the same tick for a single projectile.
    const key = e.kind + '-' + e.id + '-' + e.tick;
    if (!moments.has(key)) moments.set(key, e);
  }
  const ends = new Map<Activation, number>();
  const flights = (actions?.flights ?? [])
    .filter((f) => f.positions.length > 0)
    .map((f) => {
      const first = f.positions[0].tick;
      const last = f.positions.at(-1)!.tick;
      const activation = [...moments.values()].find(
        (e) => e.id === f.id && e.kind === f.kind && e.tick >= first && e.tick <= last + rate,
      );
      if (activation && last > activation.tick) ends.set(activation, last);
      // The final sample of a stationary effect records its disappearance.
      const penultimate = f.positions.at(-2)?.tick;
      const end =
        activation?.tick ?? (penultimate !== undefined && last - penultimate > rate / 2 ? penultimate + 1 : last + 1);
      return { ...f, first, end };
    });
  const effects = Array.from(moments.values(), (e) => {
    const tracked = e.kind === 'smoke' || e.kind === 'decoy' ? ends.get(e) : undefined;
    const end = tracked ?? e.tick + rate * (e.kind === 'flash' ? 0.72 : e.kind === 'frag' ? 0.85 : 1);
    return { ...e, end };
  });
  return { rate, flights, effects, fires: actions?.fires ?? [], shots: actions?.shots ?? [] };
}

export type ActionIndex = ReturnType<typeof indexActions>;

// Every visual is evaluated from demo time. Pausing, seeking and changing the
// playback speed must produce the same picture for a given tick.
export function shotsAt(index: ActionIndex, tick: number) {
  const pulses = new Map<string, number>();
  const duration = index.rate * 0.28;
  for (let i = findLastIndexAtOrBeforeTick(index.shots, tick); i >= 0; i--) {
    const s = index.shots[i];
    if (tick - s.tick >= duration) break;
    if (!pulses.has(s.player)) pulses.set(s.player, (tick - s.tick) / duration);
  }
  return pulses;
}

function trailAt(track: TimelinePosition[], tick: number, rate: number) {
  const last = findLastIndexAtOrBeforeTick(track, tick);
  const samples: TimelinePosition[] = [];
  let cursor = last;
  const step = Math.max(1, Math.round(rate / 28));
  let next = tick;
  while (cursor >= 0 && tick - track[cursor].tick <= rate * 0.76) {
    const p = track[cursor];
    if (cursor === last || cursor === 0 || p.tick <= next) {
      samples.push(p);
      next = p.tick - step;
    }
    cursor--;
  }
  return samples.reverse();
}

export function utilityAt(index: ActionIndex, tick: number) {
  const flights = index.flights.flatMap((f) => {
    if (tick < f.first || tick >= f.end) return [];
    const points = trailAt(f.positions, tick, index.rate);
    if (!points.length) return [];
    return [{ id: f.id, kind: f.kind, points, head: points.at(-1)! }];
  });
  const effects = index.effects.flatMap((e) =>
    tick >= e.tick && tick < e.end
      ? [{ ...e, age: (tick - e.tick) / index.rate, remaining: (e.end - tick) / index.rate }]
      : [],
  );
  const fires = index.fires.flatMap((f) => {
    const hull = f.convexHulls[findLastIndexAtOrBeforeTick(f.convexHulls, tick)];
    if (!hull || hull.points.length < 6 || hull.points.length % 2 !== 0 || tick > f.convexHulls.at(-1)!.tick) return [];
    const { points } = hull;
    let x = 0,
      y = 0;
    for (let i = 0; i < points.length; i += 2) {
      x += points[i];
      y += points[i + 1];
    }
    return [{ z: f.z, points, center: { x: (x * 2) / points.length, y: (y * 2) / points.length } }];
  });
  return { flights, effects, fires };
}
