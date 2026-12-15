import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { Timeline, ReplayEvent } from 'csdm/common/pov';
import { formatTime } from 'csdm/common/pov';
import type { usePovLabel } from './use-pov-label';

type Label = ReturnType<typeof usePovLabel>;
export type Item = ReplayEvent & { index: string };
export type Objective = ReplayEvent & { kind: Exclude<ReplayEvent['kind'], 'kill'> };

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
    return event.assist
      ? [result, l(event.flashAssist ? 'flashAssist' : 'assist') + ' ' + event.assist].join(' · ')
      : result;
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

// One time coordinate system, including freeze time, pauses and overtime.
// Following playback can cross a round boundary without changing the scale.
// Keep fractional viewport edges. Rounding a half-tick here on every wheel
// event would slowly move the time under a stationary pointer.
export function viewBounds(timeline: Timeline, tick: number, zoom: number, center: number, follow = true) {
  const start = 0;
  const end = Math.max(1, timeline.tickCount);
  const span = Math.min(end, Math.max(1, end / zoom));
  const clamp = (left: number) => Math.max(0, Math.min(end - span, left));
  let lo = clamp(center - span / 2);
  if (follow && (tick < lo || tick > lo + span)) lo = clamp(tick - span / 2);
  return { lo, hi: lo === end - span ? end : lo + span, start, end };
}

export function roundView(timeline: Timeline, index: number) {
  const round = timeline.rounds[index];
  if (!round) return;
  const start = index === 0 ? 0 : round.startTick;
  const end = timeline.rounds[index + 1]?.startTick ?? timeline.tickCount;
  if (end <= start) return;
  // Include a small slice of adjacent rounds so either can be selected in place.
  const pad = Math.round((end - start) * 0.074);
  const lo = Math.max(0, start - pad);
  const hi = Math.min(timeline.tickCount, end + pad);
  return {
    factor: Math.min(maximumZoom(timeline.tickCount, timeline.tickrate), timeline.tickCount / Math.max(1, hi - lo)),
    center: (lo + hi) / 2,
  };
}

const ctFirst: readonly TeamNumber[] = [TeamNumber.CT, TeamNumber.T];
const tFirst: readonly TeamNumber[] = [TeamNumber.T, TeamNumber.CT];

// Follow the default player's team through every side change. Never use
// the temporary clip POV or assume a fixed half length.
export function teamOrder(defaultSide?: TeamNumber) {
  return defaultSide === TeamNumber.T ? tFirst : ctFirst;
}

// The winning side belongs to the round. Its emblem stays the same when
// the viewer switches POV, even when that player's side is unavailable.
export function roundWinner(round: Timeline['rounds'][number]) {
  if (round.winnerSide === TeamNumber.CT) return 'ct';
  if (round.winnerSide === TeamNumber.T) return 't';
}

export function roundResult(round: Timeline['rounds'][number], defaultPlayer: string) {
  const side = round.playerSides?.[defaultPlayer];
  if ((side !== TeamNumber.CT && side !== TeamNumber.T) || !roundWinner(round)) return 'unknown';
  return side === round.winnerSide ? 'won' : 'lost';
}

export function maximumZoom(length: number, rate: number) {
  return Math.max(1, length / Math.max(1, rate / 2));
}

// Each wheel notch or keyboard step adds the same number of pixels per second.
// Keep precision scrolling fractional, including input from touchpads.
export function linearZoom(factor: number, steps: number, limit: number) {
  const next = Math.round((Math.min(factor, limit) + steps * 0.5) * 10000) / 10000;
  // Fitting an interval gives fractional steps. Absorb cumulative rounding
  // when the last reverse step reaches the full match.
  return next < 1.0008 ? 1 : Math.min(limit, next);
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
  const span = Math.max(1, (end - start) / factor);
  const fraction = position ?? (Math.max(lo, Math.min(hi, anchor)) - lo) / (hi - lo);
  const left = Math.max(start, Math.min(end - span, anchor - span * fraction));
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

// Always preserve the exact segment boundaries on the rail. The clickable
// labels may borrow a few pixels from a neighbour to fit every round number.
export function roundSections(timeline: Timeline, lo: number, hi: number, width: number) {
  const { rounds, tickCount } = timeline;
  const px = (tick: number) => ((Math.max(lo, Math.min(hi, tick)) - lo) * width) / Math.max(1, hi - lo);
  const visible = rounds
    .map((round, i) => {
      const start = px(i === 0 ? 0 : round.startTick);
      const end = px(rounds[i + 1]?.startTick ?? tickCount);
      return { i, round, start, end, center: (start + end) / 2, labelStart: start, labelEnd: end, row: 0 };
    })
    .filter((s) => s.end > s.start);
  if (!visible.length) return visible;
  // A pair of very short rounds may share less space than a single two-digit
  // label. Stagger only the numbers when the adjacent labels cannot both fit.
  const minLabel = 17;
  // Clipping an otherwise wide round at the viewport edge must not move
  // the entire header while the user pans or zooms.
  const minSpan = (minLabel * (hi - lo)) / Math.max(1, width);
  const compressedPair = visible.some(({ i }, index) => {
    if (index === 0) return false;
    const start = i === 1 ? 0 : rounds[i - 1].startTick;
    return (rounds[i + 1]?.startTick ?? tickCount) - start < minSpan;
  });
  const rows =
    !compressedPair && visible.length * minLabel <= width
      ? 1
      : Math.max(2, Math.ceil(visible.length / Math.max(1, Math.floor(width / 21))));
  if (rows === 1) {
    // Keep spare width for long rounds. An almost uniform minimum forces
    // numbers into the next round when several short rounds occur in a row.
    const gap = Math.max(minLabel, Math.min(21, (width * 0.72) / visible.length));
    const breaks = visible.slice(1).map((s) => ({ anchor: s.start - gap / 2, center: 0 }));
    fitRow(breaks, width - gap, gap);
    for (const [i, s] of visible.entries()) {
      s.labelStart = i ? breaks[i - 1].center + gap / 2 : 0;
      s.labelEnd = i < breaks.length ? breaks[i].center + gap / 2 : width;
      s.center = (s.labelStart + s.labelEnd) / 2;
    }
  } else {
    // Very long matches in a small window use staggered labels, never ellipses.
    const gap = Math.min(26, width / Math.ceil(visible.length / rows));
    for (let row = 0; row < rows; row++) {
      const group = visible.filter((_, i) => i % rows === row).map((s) => ({ ...s, anchor: s.center }));
      fitRow(group, width, gap);
      for (const [j, label] of group.entries()) {
        const item = visible[j * rows + row];
        item.row = row;
        item.center = label.center;
        item.labelStart = label.center - gap / 2;
        item.labelEnd = label.center + gap / 2;
      }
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

export function roundScores(items: ReplayEvent[], player: string) {
  const counts = new Map<number, { kills: number; deaths: number; events: { tick: number; death: boolean }[] }>();
  for (const e of items) {
    if (e.kind !== 'kill') continue;
    const score = counts.get(e.roundNumber) ?? { kills: 0, deaths: 0, events: [] };
    const death = e.victim === player;
    if (!death && !isPlayerKill(e, player)) continue;
    if (death) score.deaths++;
    else score.kills++;
    score.events.push({ tick: e.tick, death });
    counts.set(e.roundNumber, score);
  }
  return counts;
}

// Only round labels may borrow width. Event positions always use true demo time.
function fitRow(markers: { anchor: number; center: number }[], width: number, gap: number) {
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

type Marker = {
  item: Item;
  members: Item[];
  anchor: number;
  lane: 'above' | 'below';
  hitWidth?: number;
  countAfter?: boolean;
  nearRail?: boolean;
  kind: ReturnType<typeof eventKind>;
};

// One row per side of the ruler. A combined marker stays on the first real
// tick in its group. Neither the icon nor the stem can slide off that tick.
export function laneMarkers(items: Item[], lo: number, hi: number, width: number, player: string) {
  const visible = items.filter((e) => e.tick >= lo && e.tick <= hi);
  const available = Math.max(1, width);
  const px = available / Math.max(1, hi - lo);
  const compact = visible.length * 34 > available;
  const markers: Marker[] = [];
  const gap = 22;
  let group: Marker | undefined;
  let lastKill = -Infinity;
  for (const item of visible) {
    const kind = eventKind(item, player);
    const anchor = (item.tick - lo) * px;
    // Keep only player events when there is too little space for objectives.
    if (compact && kind !== 'kill' && kind !== 'death') continue;
    if (kind === 'kill') {
      // Group adjacent kills, even when a plant or death intervenes. Keeping
      // the grouping threshold in pixels reveals each kill as space opens up.
      if (group && group.item.roundNumber === item.roundNumber && anchor - lastKill < gap) {
        group.members.push(item);
      } else {
        group = { item, members: [item], anchor, kind, lane: 'above' };
        markers.push(group);
      }
      lastKill = anchor;
    } else {
      markers.push({ item, members: [item], anchor, kind, lane: 'below' });
    }
  }
  // Kills and deaths stay on their respective sides. Give each objective
  // the clearer side when there isn't room for its icon below the ruler.
  for (const marker of markers) {
    if (marker.kind === 'kill' || marker.kind === 'death') continue;
    let above = gap;
    let below = gap;
    for (const other of markers) {
      if (other === marker) continue;
      const distance = Math.abs(other.anchor - marker.anchor);
      if (other.lane === 'above') above = Math.min(above, distance);
      else below = Math.min(below, distance);
    }
    if (above > below) marker.lane = 'above';
    // If both sides are busy, shorten the kit's stem so its silhouette
    // stays legible between the rail and the nearby player events.
    if (marker.kind === 'defuse' && Math.max(above, below) < 14) marker.nearRail = true;
  }
  // Narrow both hit areas where adjacent rounds meet. This applies on
  // either side, including consecutive deaths in very short rounds.
  const previous: Partial<Record<Marker['lane'], Marker>> = {};
  for (const marker of markers) {
    const last = previous[marker.lane];
    // The count can change sides, but the symbol always points to the actual tick.
    if (marker.members.length > 1) {
      const freeLeft = last ? marker.anchor - last.anchor - (last.countAfter ? 9 : 0) : Infinity;
      marker.countAfter = (marker.anchor < 17 || freeLeft < 25) && available - marker.anchor >= 17;
    }
    if (last && marker.anchor - last.anchor < gap) {
      const room = Math.max(7, Math.floor(marker.anchor - last.anchor));
      last.hitWidth = Math.min(last.hitWidth ?? gap, room);
      marker.hitWidth = room;
    }
    previous[marker.lane] = marker;
  }
  return { markers, compact, railY: 35, height: 92 };
}

// A grouped click seeks to its first kill and expands the smallest interval
// that shows the whole group. Equal-tick events share a playhead destination.
export function clusterView(timeline: Timeline, members: Item[], width: number) {
  const first = members[0].tick;
  const last = members.at(-1)!.tick;
  const total = Math.max(1, timeline.tickCount);
  const span = Math.max(last - first, 1);
  const pad = Math.max(timeline.tickrate, span * 0.22);
  let shortest = Infinity;
  for (let i = 1; i < members.length; i++) {
    const delta = members[i].tick - members[i - 1].tick;
    if (delta > 0) shortest = Math.min(shortest, delta);
  }
  const window = Math.max(span * 1.15, Math.min(span + 2 * pad, (shortest * width) / 32));
  return {
    factor: Math.max(1, Math.min(maximumZoom(total, timeline.tickrate), total / window)),
    center: (first + last) / 2,
  };
}

// Some demos end movement sampling just before the last event. Never extrapolate
// beyond the recorded positions or borrow a position from a different round.
export function replayPositionTick(tick: number, end: number, last: number | undefined, rate: number) {
  return last !== undefined && last >= 0 && tick >= end && tick > last && last >= end - Math.ceil(rate / 4)
    ? last
    : tick;
}

export const objectiveDuration = 1.6;

export function activeObjective(events: ReplayEvent[], tick: number, rate: number) {
  const latest = events.findLast((e): e is Objective => e.kind !== 'kill' && e.tick <= tick);
  if (latest && (latest.kind === 'plant' || tick - latest.tick < rate * objectiveDuration)) return latest;
}

export function deathsAtTick(events: ReplayEvent[], tick: number) {
  const deaths = new Map<string, number>();
  for (const event of events) {
    if (event.tick > tick) break;
    if (event.kind === 'kill' && event.victim && event.victim !== '0') deaths.set(event.victim, event.tick);
  }
  return deaths;
}

type Point = { x: number; y: number };
type MapPoint = Point & { name: string; selected: boolean };

// The defuse event is normally at the player's feet. Keep the kit clear
// of the player badges without moving any of the player positions.
export function placeDefuseIcon(site: Point, badges: Point[], radius: number, unit: number) {
  const edge = 11 * unit;
  const gap = radius + edge;
  const clear = (p: Point) => badges.every((b) => Math.hypot(b.x - p.x, b.y - p.y) >= gap);
  if (clear(site)) return site;
  for (const distance of [gap + 3 * unit, 2 * gap]) {
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      const x = site.x + Math.sin(angle) * distance;
      const y = site.y - Math.cos(angle) * distance;
      if (x < edge || y < edge || x > 1000 - edge || y > 1000 - edge) continue;
      if (clear({ x, y })) return { x, y };
    }
  }
  return site;
}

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
