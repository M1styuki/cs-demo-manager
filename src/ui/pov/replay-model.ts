import type { Timeline, ReplayEvent } from 'csdm/common/pov';
import { formatTime } from 'csdm/common/pov';
import type { usePovLabel } from './use-pov-label';

type Label = ReturnType<typeof usePovLabel>;
export type Item = ReplayEvent & { index: string };

export function labelEvent(event: ReplayEvent, l: Label) {
  if (event.kind === 'kill')
    return [event.name || '—', event.headshot ? l('hs') : l('kill'), event.victimName || '—'].join('  ');
  return [event.name, l(event.kind), event.site].filter(Boolean).join('  ');
}

export function describeEvent(event: ReplayEvent, rate: number, l: Label) {
  return ['R' + event.roundNumber, formatTime(event.tick, rate), labelEvent(event, l)].join(' · ');
}

export function forPlayer(event: ReplayEvent, player: string) {
  return event.kind !== 'kill' || event.player === player || event.victim === player;
}

export function roundIndex(timeline: Timeline, tick: number) {
  return Math.max(
    0,
    timeline.rounds.findLastIndex((round) => round.startTick <= tick),
  );
}

export function viewBounds(timeline: Timeline, tick: number, zoom: number, center: number) {
  const i = roundIndex(timeline, tick);
  const start = i === 0 ? 0 : timeline.rounds[i].startTick;
  const end =
    timeline.rounds[i + 1]?.startTick !== undefined ? timeline.rounds[i + 1].startTick - 1 : timeline.tickCount;
  const span = Math.max(1, Math.round((end - start) / zoom));
  const base = Math.max(start, Math.min(end - span, Math.round(center - span / 2)));
  const lo =
    tick >= base && tick <= base + span
      ? base
      : Math.max(start, Math.min(end - span, Math.floor((tick - start) / span) * span + start));
  return { lo, hi: lo + span, start, end };
}

// Group by rendered pixel distance, keeping a stable chronological list for cycling.
export function groupItems(items: Item[], lo: number, hi: number, width: number) {
  const groups: Item[][] = [];
  const offset = (tick: number) => Math.max(16, Math.min(width - 16, ((tick - lo) * width) / (hi - lo)));
  for (const item of items) {
    if (item.tick < lo || item.tick > hi) continue;
    const group = groups.at(-1);
    if (group && offset(item.tick) - offset(group[0].tick) < 36) group.push(item);
    else groups.push([item]);
  }
  return groups;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
// Keep the selected player's label first. Hide secondary labels if every nearby slot is occupied.
export function placeNames(points: { x: number; y: number; name: string; selected: boolean }[]) {
  const boxes: { x: number; y: number; half: number }[] = [];
  const labels = new Map<number, { x: number; y: number; caption: string }>();
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    const letters = [...segmenter.segment(point.name)].slice(0, point.selected ? 11 : 8).map((part) => part.segment);
    const caption = letters.join('');
    const half =
      10 + letters.reduce((width, c) => width + (c.charCodeAt(0) < 128 ? 0.64 : 1), 0) * (point.selected ? 19 : 16);
    const shifts = [
      [0, -64],
      [0, 68],
      [half + 32, 0],
      [-half - 32, 0],
      [0, -120],
      [0, 124],
      [half + 32, -62],
      [-half - 32, -62],
      [half + 32, 66],
      [-half - 32, 66],
      [0, -177],
      [0, 181],
    ];
    for (const [dx, dy] of shifts) {
      const x = Math.max(half, Math.min(1000 - half, point.x + dx));
      const y = point.y + dy;
      if (y < 27 || y > 973) continue;
      if (boxes.some((b) => Math.abs(b.x - x) < b.half + half && Math.abs(b.y - y) < 50)) continue;
      if (points.some((p) => Math.abs(p.x - x) < half + 26 && Math.abs(p.y - y) < 51)) continue;
      boxes.push({ x, y, half });
      labels.set(i, { x: x - point.x, y: y - point.y, caption });
      break;
    }
  }
  return labels;
}
