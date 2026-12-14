import type { Timeline, ReplayEvent } from 'csdm/common/pov';
import { formatTime } from 'csdm/common/pov';
import type { usePovLabel } from './use-pov-label';

type Label = ReturnType<typeof usePovLabel>;
export type Item = ReplayEvent & { index: string };

export function roundName(number: number, l: Label) {
  return [l('roundPrefix'), number, l('round')].join(' ');
}

export function isWorldEvent(event: ReplayEvent) {
  return event.kind === 'kill' && event.player === '0' && event.name === 'World';
}

export function eventKind(event: ReplayEvent, player: string) {
  if (isWorldEvent(event)) return 'death';
  return event.kind === 'kill' && event.victim === player ? 'death' : event.kind;
}

export function eventAction(event: ReplayEvent, l: Label) {
  if (event.kind === 'kill') return event.headshot ? l('hsKill') : l('kill');
  const verb = l(event.kind === 'plant' ? 'placed' : event.kind === 'defuse' ? 'defused' : 'exploded');
  return event.site ? [event.site, l('site'), verb].join(' ') : verb;
}

export function labelEvent(event: ReplayEvent, l: Label) {
  if (isWorldEvent(event)) return [event.victimName || '—', l('worldDeath')].join(' ');
  if (event.kind === 'kill') {
    const result = [event.name || '—', eventAction(event, l), event.victimName || '—'].join(' ');
    return event.assist ? [result, l('assist') + ' ' + event.assist].join(' · ') : result;
  }
  return [event.name, eventAction(event, l)].filter(Boolean).join('  ');
}

export function describeEvent(event: ReplayEvent, rate: number, l: Label) {
  return [roundName(event.roundNumber, l), formatTime(event.tick, rate), labelEvent(event, l)].join(' · ');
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

export function viewBounds(timeline: Timeline, tick: number, zoom: number, center: number, whole = false) {
  const i = roundIndex(timeline, tick);
  const start = whole || i === 0 ? 0 : timeline.rounds[i].startTick;
  const end =
    !whole && timeline.rounds[i + 1]?.startTick !== undefined
      ? timeline.rounds[i + 1].startTick - 1
      : timeline.tickCount;
  const span = Math.max(1, Math.round((end - start) / zoom));
  const base = Math.max(start, Math.min(end - span, Math.round(center - span / 2)));
  const lo =
    tick >= base && tick <= base + span
      ? base
      : Math.max(start, Math.min(end - span, Math.floor((tick - start) / span) * span + start));
  return { lo, hi: lo + span, start, end };
}

// Align labels to round numbers of seconds in demo time rather than dividing
// a round into arbitrary fractions. Pixel density determines the interval.
export function timeScale(lo: number, hi: number, rate: number, width: number) {
  const minimum = ((hi - lo) * 84) / (Math.max(1, width) * rate);
  const step =
    [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 20, 30, 60, 120, 180, 300, 600].find((n) => n >= minimum) ??
    Math.ceil(minimum / 60) * 60;
  const divisions = step === 2 || step === 0.2 ? 4 : 5;
  const minor = (step * rate) / divisions;
  const points = [];
  for (let n = Math.ceil(lo / minor); n <= Math.floor(hi / minor); n++) {
    const value = n * minor;
    const clock = formatTime(value, rate);
    points.push({ tick: value, label: n % divisions === 0 ? clock.slice(0, step < 1 ? -2 : -4) : '' });
  }
  return points;
}

// Give the current round and every fifth round first choice of label space.
// The section boundaries always follow the demo, including pauses between rounds.
export function roundSections(timeline: Timeline, lo: number, hi: number, width: number, active: number) {
  const { rounds, tickCount } = timeline;
  const px = (tick: number) => ((Math.max(lo, Math.min(hi, tick)) - lo) * width) / (hi - lo);
  const visible = rounds
    .map((round, i) => {
      const start = px(i === 0 ? 0 : round.startTick);
      const end = px(rounds[i + 1]?.startTick ?? tickCount);
      const center = Math.max(38, Math.min(width - 38, (start + end) / 2));
      const priority = i === active ? 0 : i === 0 || i === rounds.length - 1 ? 1 : round.number % 5 === 0 ? 2 : 3;
      return { i, round, start, end, center, priority, show: false };
    })
    .filter(({ end, start }) => end > start);
  const labels: number[] = [];
  const dense = visible.length * 168 > width;
  for (const section of visible.toSorted((a, b) => a.priority - b.priority)) {
    if (dense && section.priority === 3) continue;
    const left = Math.max(38, ...labels.filter((p) => p < section.center).map((p) => p + 84));
    const right = Math.min(width - 38, ...labels.filter((p) => p >= section.center).map((p) => p - 84));
    const center = Math.max(left, Math.min(right, section.center));
    if (left <= right && Math.abs(center - section.center) <= 14) {
      section.center = center;
      section.show = true;
      labels.push(section.center);
    }
  }
  return visible;
}

type Marker = { items: Item[]; anchor: number; center: number };

// The event dots always stay at their actual ticks. Only the captions move.
// Fit neighbouring captions as a group, sharing the displacement between them.
// If this would move a caption too far from its dot, offer a list of the events.
export function groupItems(items: Item[], lo: number, hi: number, width: number) {
  const half = 25;
  const gap = 46;
  const limit = 38;
  const markers: Marker[] = [];
  if (width < half * 2 || hi <= lo) return markers;
  for (const item of items) {
    if (item.tick < lo || item.tick > hi) continue;
    const x = ((item.tick - lo) * width) / (hi - lo);
    const previous = markers.at(-1);
    if (previous && x - previous.anchor < 7) {
      previous.anchor += (x - previous.anchor) / (previous.items.length + 1);
      previous.items.push(item);
    } else markers.push({ items: [item], anchor: x, center: x });
  }
  while (markers.length) {
    const blocks: { begin: number; end: number; mean: number }[] = [];
    for (const [i, marker] of markers.entries()) {
      let block = { begin: i, end: i, mean: marker.anchor - i * gap };
      while (blocks.length && blocks.at(-1)!.mean > block.mean) {
        const other = blocks.pop()!;
        const a = other.end - other.begin + 1;
        const b = block.end - block.begin + 1;
        block = { begin: other.begin, end: i, mean: (other.mean * a + block.mean * b) / (a + b) };
      }
      blocks.push(block);
    }
    const maximum = width - half - (markers.length - 1) * gap;
    for (const { begin, end, mean } of blocks) {
      for (let i = begin; i <= end; i++) markers[i].center = Math.min(maximum, Math.max(half, mean)) + i * gap;
    }
    const crowded = markers.findIndex((m) => Math.abs(m.center - m.anchor) > limit || m.center < half);
    if (crowded === -1 || markers.length === 1) break;
    const nearLeft =
      crowded > 0 &&
      (crowded === markers.length - 1 ||
        markers[crowded].anchor - markers[crowded - 1].anchor <= markers[crowded + 1].anchor - markers[crowded].anchor);
    const left = nearLeft ? crowded - 1 : crowded;
    const a = markers[left],
      b = markers[left + 1];
    a.anchor = (a.anchor * a.items.length + b.anchor * b.items.length) / (a.items.length + b.items.length);
    a.items.push(...b.items);
    markers.splice(left + 1, 1);
  }
  return markers;
}

// Some demos end movement sampling just before the last event. Never extrapolate
// beyond the recorded positions or borrow a position from a different round.
export function replayPositionTick(tick: number, end: number, last: number | undefined, rate: number) {
  return last !== undefined && last >= 0 && tick >= end && tick > last && last >= end - Math.ceil(rate / 4)
    ? last
    : tick;
}

export function deathsAtTick(events: ReplayEvent[], tick: number) {
  const deaths = new Map<string, number>();
  for (const event of events) {
    if (event.tick > tick) break;
    if (event.kind === 'kill' && event.victim && event.victim !== '0') deaths.set(event.victim, event.tick);
  }
  return deaths;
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
