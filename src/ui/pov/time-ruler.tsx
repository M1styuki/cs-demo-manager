import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { formatTime, type Cut, type Timeline } from 'csdm/common/pov';
import { usePovLabel } from './use-pov-label';
import { StudioDialog, StudioIcon } from './studio-controls';
import { EventNotice } from './event-feed';
import {
  describeEvent,
  eventKind,
  groupItems,
  roundIndex,
  roundName,
  roundSections,
  timeScale,
  viewBounds,
  type Item,
} from './replay-model';

type Props = {
  timeline: Timeline;
  tick: number;
  cut: Cut;
  items: Item[];
  list: Item[];
  highlighted?: Item;
  busy: boolean;
  inspect: (event?: Item) => void;
  seek: (tick: number) => void;
  setCut: (cut: Cut) => void;
};

type Drag = {
  anchor: number;
  startX: number;
  lo: number;
  hi: number;
  moving: boolean;
  scrub: boolean;
  single: boolean;
  edge?: 'start' | 'end';
};

export function TimeRuler({ timeline, tick, cut, items, list, highlighted, busy, inspect, seek, setCut }: Props) {
  const l = usePovLabel();
  const { rounds, tickrate: rate, tickCount: total } = timeline;
  const [whole, setWhole] = useState(false);
  const [zoom, setZoom] = useState({ factor: 1, center: 0 });
  const [hover, setHover] = useState<number>();
  const [choice, setChoice] = useState<Item[]>();
  const [chooseRound, setChooseRound] = useState(false);
  const [width, setWidth] = useState(1024);
  const currentRound = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const index = roundIndex(timeline, tick);
  const round = rounds[index];
  const { lo, hi } = viewBounds(timeline, tick, zoom.factor, zoom.center, whole);
  const at = (value: number) => formatTime(value, rate);
  const pct = (value: number) => (100 * (value - lo)) / (hi - lo) + '%';
  const popupLeft = (value: number, margin: number) =>
    Math.max(margin, Math.min(width - margin, ((value - lo) * width) / (hi - lo)));
  const labels = useMemo(() => timeScale(lo, hi, rate, width), [lo, hi, rate, width]);
  const markers = useMemo(() => (whole ? [] : groupItems(list, lo, hi, width)), [list, whole, lo, hi, width]);
  const sections = useMemo(
    () => (whole ? roundSections(timeline, lo, hi, width, index) : []),
    [whole, timeline, lo, hi, width, index],
  );
  const counts = useMemo(() => {
    const map = new Map<number, { total: number; kills: number }>();
    for (const item of items) {
      const count = map.get(item.roundNumber) ?? { total: 0, kills: 0 };
      count.total++;
      if (
        item.kind === 'kill' &&
        item.player === cut.player &&
        item.victim !== cut.player &&
        (!item.side || !item.victimSide || item.side !== item.victimSide)
      )
        count.kills++;
      map.set(item.roundNumber, count);
    }
    return map;
  }, [items, cut.player]);
  const recent = list.findLast((item) => item.tick <= tick);
  const hoverRound = hover === undefined ? undefined : rounds[roundIndex(timeline, hover)];
  useLayoutEffect(() => {
    const element = rail.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      observer.disconnect();
    };
  }, []);
  useEffect(() => {
    if (chooseRound) {
      const row = currentRound.current;
      row?.scrollIntoView({ block: 'center' });
      row?.focus({ preventScroll: true });
    }
  }, [chooseRound]);
  const goRound = (i: number) => {
    const r = rounds[i];
    if (!r) return;
    seek(r.freezetimeEndTick > r.startTick && r.freezetimeEndTick < r.endTick ? r.freezetimeEndTick : r.startTick);
    setZoom({ factor: 1, center: r.startTick });
    setHover(undefined);
    inspect();
    setChooseRound(false);
  };
  const setMode = (match: boolean) => {
    setWhole(match);
    setZoom({ factor: 1, center: tick });
    setHover(undefined);
    inspect();
  };
  const pointer = (x: number) => {
    const box = rail.current!.getBoundingClientRect();
    const a = drag.current?.lo ?? lo;
    const b = drag.current?.hi ?? hi;
    return Math.round(a + Math.max(0, Math.min(1, (x - box.left) / Math.max(1, box.width))) * (b - a));
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const value = pointer(e.clientX);
    const onMarker = (e.target as HTMLElement).closest('button,[data-dot]');
    setHover(!d && onMarker ? undefined : value);
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (Math.abs(e.clientX - d.startX) > 3) d.moving = true;
    if (!d.moving) return;
    if (!d.scrub) {
      if (d.edge && d.single) setCut({ ...cut, [d.edge]: value });
      else if (d.anchor !== value) setCut({ ...cut, start: Math.min(d.anchor, value), end: Math.max(d.anchor, value) });
    }
    seek(value);
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const element = e.target as HTMLElement;
    if (busy || drag.current || e.button !== 0 || !e.isPrimary || element.closest('button')) return;
    const value = element.dataset.dot === undefined ? pointer(e.clientX) : Number(element.dataset.dot);
    const edge = element.dataset.edge as 'start' | 'end' | undefined;
    const scrub = element.dataset.scrub !== undefined;
    drag.current = {
      anchor: edge === 'start' ? cut.end : edge === 'end' ? cut.start : value,
      startX: e.clientX,
      moving: false,
      scrub,
      single: cut.end <= cut.start,
      edge,
      lo,
      hi,
    };
    inspect();
    e.currentTarget.setPointerCapture(e.pointerId);
    seek(edge ? cut[edge] : scrub ? tick : value);
  };
  const visibleStart = Math.max(lo, cut.start);
  const visibleEnd = Math.min(hi, cut.end);
  const closeChoice = () => {
    setChoice(undefined);
    inspect();
  };
  const showRounds = () => {
    seek(tick);
    setChooseRound(true);
  };
  return (
    <>
      <div className="round-nav">
        <button onClick={() => goRound(index - 1)} disabled={index === 0}>
          <StudioIcon name="left" size={15} />
          {l('prevRound')}
        </button>
        <button
          data-round-select=""
          onClick={showRounds}
          title={l('roundPicker')}
          disabled={!round}
          aria-haspopup="dialog"
        >
          {round ? roundName(round.number, l) : l('rounds')}
          <StudioIcon name="down" size={15} />
        </button>
        <button disabled={index >= rounds.length - 1} onClick={() => goRound(index + 1)}>
          {l('nextRound')}
          <StudioIcon name="right" size={15} />
        </button>
        <span data-drag-hint="">{l(whole ? 'matchHint' : 'dragToTrim')}</span>
        <div className="scale-tools" role="group" aria-label={l('scope')}>
          <button aria-pressed={!whole} onClick={() => setMode(false)}>
            {l('roundView')}
          </button>
          <button aria-pressed={whole} onClick={() => setMode(true)}>
            {l('matchView')}
          </button>
        </div>
        <div data-zoom="" role="group" aria-label={l('timelineZoom')}>
          <button
            onClick={() => setZoom({ factor: zoom.factor / 2, center: tick })}
            disabled={zoom.factor === 1}
            title={l('zoomOut')}
          >
            <StudioIcon name="minus" size={15} />
            {l('zoomLess')}
          </button>
          <button
            disabled={zoom.factor === 1}
            onClick={() => setZoom({ factor: 1, center: tick })}
            title={l('restoreZoom')}
            aria-label={l('restoreZoom')}
          >
            {zoom.factor}×{zoom.factor > 1 && ' ' + l('resetScale')}
          </button>
          <button
            onClick={() => setZoom({ factor: zoom.factor * 2, center: tick })}
            disabled={zoom.factor >= 16}
            title={l('center')}
          >
            <StudioIcon name="add" size={15} />
            {l('zoomPlus')}
          </button>
        </div>
      </div>
      <div
        className="ruler"
        ref={rail}
        data-full={whole}
        onPointerDown={down}
        onPointerMove={move}
        onLostPointerCapture={() => {
          drag.current = null;
          setHover(undefined);
        }}
        onPointerLeave={() => setHover(undefined)}
        role="group"
        aria-label={l('clock')}
      >
        <div className="time-labels" aria-hidden="true">
          {labels.map(({ tick: value, label }) => {
            const edge = ((value - lo) * width) / (hi - lo);
            const align = edge < 26 ? 'start' : width - edge < 26 ? 'end' : undefined;
            return (
              <i key={value} style={{ left: pct(value) }} data-major={!!label}>
                {label && <time data-align={align}>{label}</time>}
              </i>
            );
          })}
        </div>
        <div data-line="">
          <div data-played="" style={{ width: pct(tick) }} />
          {sections.map(({ round: r, i, start, end }) => (
            <span
              key={r.number}
              data-section=""
              data-active={index === i}
              data-past={i < index}
              style={{ left: start, width: end - start }}
            />
          ))}
          {!whole && round && round.freezetimeEndTick > lo && (
            <div className="freeze" style={{ width: pct(Math.min(hi, round.freezetimeEndTick)) }} />
          )}
          {!whole && round && round.endTick < hi && (
            <div className="post" style={{ left: pct(Math.max(lo, round.endTick)) }} />
          )}
          {visibleEnd > visibleStart && (
            <div className="span" style={{ left: pct(visibleStart), width: pct(lo + visibleEnd - visibleStart) }} />
          )}
        </div>
        {(['start', 'end'] as const).map(
          (edge) =>
            (cut.end > cut.start || cut[edge] > 0) &&
            cut[edge] >= lo &&
            cut[edge] <= hi && (
              <i
                key={edge}
                data-edge={edge}
                style={{ left: pct(cut[edge]) }}
                title={l(edge === 'start' ? 'in' : 'out') + ' · ' + at(cut[edge])}
              />
            ),
        )}
        {markers.map(({ items: group, center, anchor }) => {
          const item =
            group.find((entry) => entry === highlighted) ?? group.find((entry) => entry === recent) ?? group[0];
          const kind = group.length > 1 ? 'group' : eventKind(item, cut.player);
          const current = group.some((entry) => entry === (highlighted ?? recent));
          const label =
            kind === 'group' ? group.length + l('entries') : l(kind === 'kill' && item.headshot ? 'hs' : kind);
          return (
            <React.Fragment key={group[0].index}>
              {group.map((entry) => (
                <i
                  key={entry.index}
                  data-dot={entry.tick}
                  aria-hidden="true"
                  onPointerEnter={() => {
                    if (!drag.current) inspect(entry);
                  }}
                  onPointerLeave={() => inspect()}
                  data-kind={eventKind(entry, cut.player)}
                  data-is-current={entry === (highlighted ?? recent)}
                  style={{ left: pct(entry.tick) }}
                />
              ))}
              <svg
                data-stem=""
                data-kind={kind}
                aria-hidden="true"
                viewBox={'0 0 ' + width + ' 18'}
                preserveAspectRatio="none"
              >
                <path
                  d={'M' + anchor + ' 0 V4 L' + center + ' 14 V18'}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.2}
                />
              </svg>
              <button
                data-caption=""
                data-kind={kind}
                data-current={current}
                style={{ left: (100 * center) / width + '%' }}
                title={group.length > 1 ? group.map((entry) => describeEvent(entry, rate, l)).join('\n') : undefined}
                onFocus={() => inspect(item)}
                onBlur={() => inspect()}
                aria-label={group.length > 1 ? l('eventsInGroup') + ' · ' + label : describeEvent(item, rate, l)}
                onPointerEnter={() => {
                  setHover(undefined);
                  inspect(item);
                }}
                onPointerLeave={() => inspect()}
                onClick={() => {
                  if (group.length === 1) seek(item.tick);
                  else {
                    seek(tick);
                    setChoice(group);
                  }
                }}
              >
                {label}
                {group.length > 1 && <StudioIcon name="down" size={12} />}
              </button>
            </React.Fragment>
          );
        })}
        {sections.map(
          ({ i, round: r, center, show }) =>
            show && (
              <button
                data-round-label=""
                key={r.number}
                aria-current={index === i}
                style={{ left: center }}
                title={roundName(r.number, l) + ' · ' + at(r.startTick) + ' · ' + l('openRound')}
                onClick={() => {
                  setMode(false);
                  goRound(i);
                }}
              >
                {roundName(r.number, l)}
              </button>
            ),
        )}
        <div
          className="playhead"
          data-scrub=""
          style={{ left: pct(tick) }}
          role="slider"
          tabIndex={busy ? -1 : 0}
          aria-label={l('clock')}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={tick}
          aria-valuetext={at(tick)}
          onKeyDown={(e) => {
            if (busy) return;
            if (e.key === 'Home' || e.key === 'End' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              if (e.key === 'Home' || e.key === 'End') seek(e.key === 'Home' ? lo : hi);
              else seek(tick + (e.key === 'ArrowUp' ? 1 : -1));
            }
          }}
        />
        {hover !== undefined && hover >= lo && hover <= hi && (
          <>
            <i data-guide="" aria-hidden="true" style={{ left: pct(hover) }} />
            <time data-hover-time="" style={{ left: popupLeft(hover, whole ? 92 : 51) }}>
              {whole && hoverRound && <span>{roundName(hoverRound.number, l)}</span>}
              {at(hover)}
            </time>
          </>
        )}
        {highlighted && !whole && highlighted.tick >= lo && highlighted.tick <= hi && (
          <div data-event-peek="" aria-hidden="true" style={{ left: popupLeft(highlighted.tick, 234) }}>
            <time>{at(highlighted.tick)}</time>
            <EventNotice event={highlighted} player={cut.player} />
          </div>
        )}
      </div>
      {choice && (
        <StudioDialog title={l('eventsInGroup')} close={closeChoice}>
          <div data-event-choice="">
            {choice.map((event) => (
              <button
                key={event.index}
                onClick={() => {
                  seek(event.tick);
                  closeChoice();
                }}
              >
                <time>{at(event.tick)}</time>
                <EventNotice event={event} player={cut.player} />
              </button>
            ))}
          </div>
        </StudioDialog>
      )}
      {chooseRound && (
        <StudioDialog title={l('roundPicker')} close={() => setChooseRound(false)}>
          <div data-round-summary="">
            <span>
              {l('pov')}
              <b>{timeline.players.find((p) => p.steamId === cut.player)?.name}</b>
            </span>
            <span>
              {rounds.length} {l('round')} · {items.length} {l('eventCount')}
            </span>
          </div>
          <div data-round-choice="">
            {rounds.map((r, i) => (
              <button
                key={r.number}
                ref={i === index ? currentRound : undefined}
                aria-current={i === index}
                onClick={() => goRound(i)}
                title={roundName(r.number, l) + ' · ' + at(r.startTick) + ' – ' + at(r.endTick)}
              >
                <strong>{roundName(r.number, l)}</strong>
                <time>{at(r.startTick).slice(0, -4)}</time>
                <span data-kills={(counts.get(r.number)?.kills ?? 0) > 0}>
                  {counts.get(r.number)?.kills ?? 0} {l('killCount')}
                </span>
                <span>
                  {counts.get(r.number)?.total ?? 0} {l('eventCount')}
                </span>
              </button>
            ))}
          </div>
        </StudioDialog>
      )}
    </>
  );
}
