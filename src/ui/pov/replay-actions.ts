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
  const diameter = Math.max(12, Math.min(14, width * 0.026));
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
  // Keep a resting object visible through gaps between its last movement and activation.
  while (cursor >= 0 && (cursor === last || tick - track[cursor].tick <= rate * 0.9)) {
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
    const position = findLastIndexAtOrBeforeTick(f.convexHulls, tick);
    const hull = f.convexHulls[position];
    if (!hull || hull.points.length < 6 || hull.points.length % 2 !== 0 || tick > f.convexHulls.at(-1)!.tick) return [];
    const { points } = hull;
    let x = 0,
      y = 0;
    for (let i = 0; i < points.length; i += 2) {
      x += points[i];
      y += points[i + 1];
    }
    const next = f.convexHulls[position + 1];
    const end = next?.points.length === 0 ? next.tick : f.convexHulls.at(-1)!.tick + 1;
    return [
      {
        z: f.z,
        points,
        center: { x: (x * 2) / points.length, y: (y * 2) / points.length },
        age: (tick - f.convexHulls[0].tick) / index.rate,
        remaining: (end - tick) / index.rate,
      },
    ];
  });
  return { flights, effects, fires };
}

// Sample a world-aligned grid inside the contour. Existing flames stay put
// as the contour changes, and zooming the map never reshuffles the pattern.
export function fireCells(points: number[]) {
  const cells: { x: number; y: number }[] = [];
  if (points.length < 6 || points.length % 2 || !points.every(Number.isFinite)) return cells;
  const xs = points.filter((_, i) => i % 2 === 0);
  const ys = points.filter((_, i) => i % 2 === 1);
  const bottom = Math.min(...ys);
  const top = Math.max(...ys);
  const step = Math.max(34, (top - bottom) / 10, (Math.max(...xs) - Math.min(...xs)) / 10);
  const rows = Math.floor((top - bottom) / step);
  for (let i = 0; i <= rows; i++) {
    const row = Math.ceil(bottom / step) + i;
    const y = row * step;
    // Intersect each scan line with the recorded convex outline.
    let left = Infinity,
      right = -Infinity;
    for (let j = 0, k = ys.length - 1; j < ys.length; k = j++) {
      if (ys[j] > y === ys[k] > y) continue;
      const x = xs[j] + ((y - ys[j]) * (xs[k] - xs[j])) / (ys[k] - ys[j]);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
    const offset = (row & 1) * 0.5;
    const start = Math.ceil(left / step - offset) + offset;
    for (let col = 0; col <= 10; col++) {
      const x = (start + col) * step;
      if (x > right) break;
      cells.push({ x, y });
    }
  }
  return cells;
}

// The two segments are measured in the map plane. Only accent a clearly
// visible change of direction, never tiny fluctuations while stationary.
export function isTurn(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }) {
  const ux = b.x - a.x,
    uy = b.y - a.y,
    vx = c.x - b.x,
    vy = c.y - b.y;
  const u = Math.hypot(ux, uy),
    v = Math.hypot(vx, vy);
  return Math.min(u, v) > 0.75 && ux * vx + uy * vy < 0.57 * u * v;
}
