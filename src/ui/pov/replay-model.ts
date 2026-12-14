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

function labelEvent(event: ReplayEvent, l: Label) {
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

// Objectives on the ruler are global, even with the player filter enabled.
export function isTimelineEvent(event: ReplayEvent) {
  return event.kind === 'kill' || event.kind === 'plant' || event.kind === 'explode';
}

export function viewBounds(
  timeline: Timeline,
  tick: number,
  zoom: number,
  center: number,
  whole = false,
  follow = true,
) {
  const i = roundIndex(timeline, tick);
  const start = whole || i === 0 ? 0 : timeline.rounds[i].startTick;
  const end =
    !whole && timeline.rounds[i + 1]?.startTick !== undefined
      ? timeline.rounds[i + 1].startTick - 1
      : timeline.tickCount;
  const span = Math.max(1, Math.round((end - start) / zoom));
  const base = Math.max(start, Math.min(end - span, Math.round(center - span / 2)));
  const lo =
    !follow || (tick >= base && tick <= base + span)
      ? base
      : Math.max(start, Math.min(end - span, Math.floor((tick - start) / span) * span + start));
  return { lo, hi: lo + span, start, end };
}

export function maximumZoom(length: number, rate: number) {
  return Math.max(1, length / Math.max(1, rate / 2));
}

// Each wheel notch or keyboard step adds the same number of pixels per second.
// Keep precision scrolling fractional, including input from touchpads.
export function linearZoom(factor: number, steps: number, limit: number) {
  const next = Math.round((Math.min(factor, limit) + steps * 0.5) * 10000) / 10000;
  return Math.max(1, Math.min(limit, next));
}

export function selectionView(start: number, end: number, first: number, last: number, rate: number) {
  const left = Math.max(start, first);
  const right = Math.min(end, last);
  if (right <= left) return;
  const factor = Math.min(maximumZoom(end - start, rate), Math.max(1, (end - start) / ((right - left) * 1.22)));
  return { factor, center: (left + right) / 2 };
}

export function zoomAround(
  view: { lo: number; hi: number; start: number; end: number },
  factor: number,
  anchor: number,
  position?: number,
) {
  const { lo, hi, start, end } = view;
  const span = Math.max(1, Math.round((end - start) / factor));
  const fraction = position ?? (Math.max(lo, Math.min(hi, anchor)) - lo) / (hi - lo);
  const left = Math.max(start, Math.min(end - span, Math.round(anchor - span * fraction)));
  return left + span / 2;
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
      const center = (start + end) / 2;
      const priority = i === active ? 0 : i === 0 || i === rounds.length - 1 ? 1 : round.number % 5 === 0 ? 2 : 3;
      return { i, round, start, end, center, priority, show: false, short: false };
    })
    .filter(({ end, start }) => end > start);
  const labels: number[] = [];
  const short = visible.length * 110 > width;
  const spacing = short ? 22 : 84;
  for (const section of visible.toSorted((a, b) => a.priority - b.priority)) {
    section.short = short;
    const center = Math.max(spacing / 2, Math.min(width - spacing / 2, section.center));
    if (labels.every((other) => Math.abs(other - center) >= spacing)) {
      section.center = center;
      section.show = true;
      labels.push(center);
    }
  }
  return visible;
}

function isPlayerKill(item: ReplayEvent, player: string) {
  return (
    item.kind === 'kill' &&
    item.player === player &&
    item.victim !== player &&
    (!item.side || !item.victimSide || item.side !== item.victimSide)
  );
}

export function roundScores(items: Item[], player: string) {
  const counts = new Map<number, { kills: number; deaths: number }>();
  for (const e of items) {
    if (e.kind !== 'kill') continue;
    const score = counts.get(e.roundNumber) ?? { kills: 0, deaths: 0 };
    if (isPlayerKill(e, player)) score.kills++;
    if (e.victim === player) score.deaths++;
    counts.set(e.roundNumber, score);
  }
  return counts;
}

type Marker = { item: Item; anchor: number; center: number; row: number };

// Fit the closest neighbouring icons together while preserving chronological order.
// Only the icons can move. Their pins and click destinations stay at the real ticks.
function fitRow(markers: Marker[], width: number, gap: number) {
  const half = gap / 2;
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
}

// Alternate sides on dense timelines. Every icon, even a simultaneous event,
// keeps its own click target and a straight leader back to its exact tick.
export function laneMarkers(items: Item[], lo: number, hi: number, width: number, whole: boolean, zoom: number) {
  const entries = items.filter((e) => isTimelineEvent(e) && e.tick >= lo && e.tick <= hi);
  const compact = whole && (zoom < 8 || entries.length * 36 > width);
  const desired = compact ? (width < 965 ? 14 : 17) : 26;
  const available = Math.max(1, width);
  const pressure = (entries.length * desired) / available;
  // A tight burst can require a second side even if the rest of the round is empty.
  const burst = entries.some(
    (item, i) => i >= 3 && (item.tick - entries[i - 3].tick) * available < (hi - lo) * desired * 1.12,
  );
  const rows = compact ? Math.min(6, Math.max(2, Math.ceil(pressure / 1.5) * 2)) : pressure > 0.55 || burst ? 2 : 1;
  const gap = Math.min(desired, available / Math.max(1, Math.ceil(entries.length / rows)));
  const lanes: Marker[][] = Array.from({ length: rows }, () => []);
  const markers = entries.map((item, i) => {
    const anchor = ((item.tick - lo) * available) / Math.max(1, hi - lo);
    const row = i % rows;
    const marker = { item, anchor, center: anchor, row };
    lanes[row].push(marker);
    return marker;
  });
  for (const lane of lanes) fitRow(lane, available, gap);
  const step = compact ? Math.max(12, Math.min(rows > 2 ? 16 : 19, Math.round(gap + 1))) : 24;
  const pad = compact ? 7 : 12;
  const railY = 28 + (rows > 1 ? pad + Math.floor(rows / 2) * step : 0);
  const height = railY + pad + Math.ceil(rows / 2) * step + (whole ? 25 : 4);
  const size = Math.max(1, Math.min(compact ? 15 : 18, gap - 1.5));
  return { markers, rows, gap, step, compact, pad, railY, height, size };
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
export function placeBadges(points: MapPoint[], radius = 28) {
  const edge = radius + 3;
  const badges = points.map((point) => ({ ...point }));
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = 0; i < badges.length; i++) {
      const a = badges[i];
      for (let j = i + 1; j < badges.length; j++) {
        const b = badges[j];
        const distance = Math.hypot(b.x - a.x, b.y - a.y);
        const gap = (a.selected || b.selected ? 2.7 : 2.24) * radius - distance;
        if (gap < 0.1) continue;
        const angle = distance ? Math.atan2(b.y - a.y, b.x - a.x) : (i + j) * 2.4;
        const dx = Math.cos(angle) * gap;
        const dy = Math.sin(angle) * gap;
        const share = a.selected ? 0 : b.selected ? 1 : 0.5;
        if (!a.selected) {
          a.x = Math.max(edge, Math.min(1000 - edge, a.x - dx * share));
          a.y = Math.max(edge, Math.min(1000 - edge, a.y - dy * share));
        }
        if (!b.selected) {
          b.x = Math.max(edge, Math.min(1000 - edge, b.x + dx * (1 - share)));
          b.y = Math.max(edge, Math.min(1000 - edge, b.y + dy * (1 - share)));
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
export function placeNames(points: MapPoint[], radius = 28, fontSize = 32, blocked: { x: number; y: number }[] = []) {
  const boxes: { x: number; y: number; half: number }[] = [];
  const labels = new Map<number, { x: number; y: number; caption: string; half: number }>();
  const height = fontSize * 1.5;
  const offset = radius + height * 0.78;
  const clearance = radius + fontSize * 0.24;
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    if (!point.name) continue;
    const limit = point.selected ? 11 : 8;
    const letters = Array.from(segmenter.segment(point.name.trim()), (part) => part.segment)
      .filter((c) => !/^\p{Default_Ignorable_Code_Point}+$/u.test(c))
      .slice(0, limit + 1);
    if (letters.length > limit) letters.splice(limit - 1, 2, '…');
    if (!letters.length) continue;
    const caption = letters.join('');
    const half =
      fontSize *
      (0.38 +
        letters.reduce((width, c) => width + (c.charCodeAt(0) < 128 ? 0.63 : 1), 0) * (point.selected ? 0.54 : 0.52));
    const side = half + radius + fontSize * 0.55;
    const shifts = [
      [0, -offset],
      [0, offset],
      [side, 0],
      [-side, 0],
      [0, -offset - height],
      [0, offset + height],
      [side, -offset],
      [-side, -offset],
      [side, offset],
      [-side, offset],
      [0, -offset - 2 * height],
      [0, offset + 2 * height],
      [side, -offset - height],
      [-side, -offset - height],
      [side, offset + height],
      [-side, offset + height],
    ];
    for (const [dx, dy] of shifts) {
      const x = Math.max(half, Math.min(1000 - half, point.x + dx));
      const y = point.y + dy;
      if (y < height / 2 || y > 1000 - height / 2) continue;
      if (boxes.some((b) => Math.abs(b.x - x) < b.half + half && Math.abs(b.y - y) < height)) continue;
      if (points.some((p) => Math.abs(p.x - x) < half + radius && Math.abs(p.y - y) < radius + height / 2)) continue;
      if (blocked.some((p) => Math.abs(p.x - x) < half + clearance && Math.abs(p.y - y) < height / 2 + clearance))
        continue;
      boxes.push({ x, y, half });
      labels.set(i, { x: x - point.x, y: y - point.y, caption, half });
      break;
    }
  }
  return labels;
}
