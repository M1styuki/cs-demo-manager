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

// Use two lanes before combining events. The clickable badge can move inwards at
// either edge, but its tick stays exact for seeking and the timing marks.
export function groupItems(items: Item[], lo: number, hi: number, width: number) {
  const groups: { items: Item[]; lane: number }[] = [];
  const last = [-Infinity, -Infinity];
  for (const item of items) {
    if (item.tick < lo || item.tick > hi) continue;
    const offset = Math.max(23, Math.min(width - 23, ((item.tick - lo) * width) / (hi - lo)));
    const lane = last.findIndex((previous) => offset - previous >= 48);
    if (lane < 0) {
      groups.at(-1)!.items.push(item);
    } else {
      last[lane] = offset;
      groups.push({ items: [item], lane });
    }
  }
  return groups;
}

type MapPoint = { x: number; y: number; name: string; selected: boolean };

// Space out numbered badges in radar units. Keep the POV anchored. The original
// coordinates are retained for the small leader lines on displaced badges.
export function placeBadges(points: MapPoint[]) {
  const badges = points.map((point) => ({ ...point }));
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < badges.length; i++) {
      const a = badges[i];
      for (let j = i + 1; j < badges.length; j++) {
        const b = badges[j];
        const distance = Math.hypot(b.x - a.x, b.y - a.y);
        const gap = (a.selected || b.selected ? 74 : 62) - distance;
        if (gap < 0.1) continue;
        const angle = distance ? Math.atan2(b.y - a.y, b.x - a.x) : (i + j) * 2.4;
        const dx = Math.cos(angle) * gap;
        const dy = Math.sin(angle) * gap;
        const share = a.selected ? 0 : b.selected ? 1 : 0.5;
        if (!a.selected) {
          a.x = Math.max(31, Math.min(969, a.x - dx * share));
          a.y = Math.max(31, Math.min(969, a.y - dy * share));
        }
        if (!b.selected) {
          b.x = Math.max(31, Math.min(969, b.x + dx * (1 - share)));
          b.y = Math.max(31, Math.min(969, b.y + dy * (1 - share)));
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  return badges;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
// Keep the selected player's label first. Hide secondary labels if every nearby slot is occupied.
export function placeNames(points: MapPoint[]) {
  const boxes: { x: number; y: number; half: number }[] = [];
  const labels = new Map<number, { x: number; y: number; caption: string }>();
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (!point.name) continue;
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
