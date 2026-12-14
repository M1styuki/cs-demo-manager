import { useEffect, useRef, useState } from 'react';
import type { Timeline } from 'csdm/common/pov';
import { linearZoom, maximumZoom, viewBounds, zoomAround } from './replay-model';

type View = { factor: number; center: number };
type Camera = View & { at?: number; step: number };
type Motion = { frame: number; to: Camera };

export function useTimelineView(timeline: Timeline, tick: number) {
  const total = timeline.tickCount;
  const limit = maximumZoom(total, timeline.tickrate);
  const [zoom, setZoom] = useState<Camera>({ factor: 1, center: total / 2, step: 1 });
  const flight = useRef<Motion | null>(null);
  const scale = Math.min(limit, zoom.factor);
  const { lo, hi } = viewBounds(timeline, tick, scale, zoom.center, zoom.at !== tick);
  const stop = () => {
    if (flight.current) cancelAnimationFrame(flight.current.frame);
    flight.current = null;
  };
  useEffect(
    () => () => {
      if (flight.current) cancelAnimationFrame(flight.current.frame);
    },
    [],
  );
  const move = (to: Camera, duration: number) => {
    stop();
    if (duration === 0 || window.matchMedia('(prefers-reduced-motion:reduce)').matches) {
      setZoom(to);
      return;
    }
    const dest = viewBounds(timeline, tick, to.factor, to.center, false);
    const fromSpan = hi - lo;
    const toSpan = dest.hi - dest.lo;
    const start = performance.now();
    const update = (now: number) => {
      const elapsed = Math.min(1, Math.max(0, (now - start) / duration));
      if (elapsed >= 1) {
        flight.current = null;
        setZoom(to);
        return;
      }
      const t = 1 - (1 - elapsed) ** 3;
      // Interpolate the displayed interval around the same point in time.
      // The final scale is exact and independent of animation frame rate.
      const span = fromSpan * (toSpan / fromSpan) ** t;
      const mix = fromSpan === toSpan ? t : (span - fromSpan) / (toSpan - fromSpan);
      const left = lo + (dest.lo - lo) * mix;
      setZoom({ ...to, factor: total / span, center: left + span / 2 });
      flight.current = { to, frame: requestAnimationFrame(update) };
    };
    flight.current = { to, frame: requestAnimationFrame(update) };
  };
  const frame = (view: View, at = tick) => {
    // A direct fit sets the editing precision. Subsequent wheel steps are
    // additive, so zooming back out never gets trapped at a round edge.
    const step = Math.max(1, (view.factor - 1) / 6);
    move({ ...view, at, step }, 205);
  };
  const stepBy = (steps: number, fraction?: number, markerTick?: number) => {
    const base = flight.current?.to ?? zoom;
    const factor = linearZoom(base.factor, steps * base.step, limit);
    if (factor === base.factor) return;
    const b = viewBounds(timeline, tick, base.factor, base.center, base.at !== tick);
    const anchor =
      fraction === undefined
        ? tick >= b.lo && tick <= b.hi
          ? tick
          : (b.lo + b.hi) / 2
        : (markerTick ?? b.lo + fraction * (b.hi - b.lo));
    const center = zoomAround(b, factor, anchor, fraction);
    move({ factor, center, step: factor === 1 ? 1 : base.step, at: tick }, Math.abs(steps) < 0.35 ? 45 : 116);
  };
  const pan = (center: number) => {
    const half = (hi - lo) / 2;
    move({ ...zoom, center: Math.max(half, Math.min(total - half, center)), at: tick }, 0);
  };
  return { scale, lo, hi, limit, frame, stepBy, pan, stop };
}
