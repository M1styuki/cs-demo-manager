import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useEffectEvent } from 'react';
import { formatTime, type Cut, type Timeline } from 'csdm/common/pov';
import { usePovLabel } from './use-pov-label';
import { StudioDialog, StudioIcon } from './studio-controls';
import { EliminationIcon, ObjectiveIcon } from './replay-glyphs';
import {
  describeEvent,
  eventKind,
  isTimelineEvent,
  laneMarkers,
  zoomAround,
  maximumZoom,
  roundScores,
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
  pan: boolean;
  single: boolean;
  edge?: 'start' | 'end';
};

type PinsProps = {
  layout: ReturnType<typeof laneMarkers>;
  player: string;
  rate: number;
  width: number;
  focus?: Item;
  inspect: Props['inspect'];
  seek: Props['seek'];
};

// A moving playhead doesn't require re-rendering hundreds of stationary event icons.
const TimelinePins = React.memo(function TimelinePins({
  layout,
  player,
  rate,
  width,
  focus,
  inspect,
  seek,
}: PinsProps) {
  const l = usePovLabel();
  const { markers, step, gap, railY, pad, height, size } = layout;
  const offset = (row: number) => (row % 2 === 0 ? 1 : -1) * (pad + (Math.floor(row / 2) + 0.5) * step);
  return (
    <>
      <svg data-stems="" width={width} height={height} aria-hidden="true">
        {markers.map(({ item, anchor, center, row }) => {
          const dy = offset(row);
          const fraction = 1 - (size / 2 + 1) / Math.hypot(center - anchor, dy);
          return (
            <line
              key={item.index}
              data-kind={eventKind(item, player)}
              data-current={item === focus}
              data-own={item.player === player || item.victim === player}
              x1={anchor}
              y1={railY}
              x2={anchor + (center - anchor) * fraction}
              y2={railY + dy * fraction}
            />
          );
        })}
      </svg>
      {markers.map(({ item, center, row, anchor }) => {
        const kind = eventKind(item, player);
        const own = item.player === player || item.victim === player;
        return (
          <React.Fragment key={item.index}>
            <i
              data-dot={item.tick}
              data-kind={kind}
              data-own={own}
              aria-hidden="true"
              data-is-current={item === focus}
              style={{ left: anchor }}
              onPointerEnter={() => inspect(item)}
              onPointerLeave={() => inspect()}
            />

            <button
              data-caption=""
              data-own={own}
              data-kind={kind}
              data-lane={row}
              data-current={item === focus}
              data-event-tick={item.tick}
              style={{ left: center, width: Math.max(1, gap - 1), height: step - 1, top: railY + offset(row) }}
              aria-label={describeEvent(item, rate, l)}
              onFocus={() => inspect(item)}
              onBlur={() => inspect()}
              onPointerEnter={() => {
                inspect(item);
              }}
              onPointerLeave={() => inspect()}
              onClick={() => seek(item.tick)}
            >
              {kind === 'plant' || kind === 'explode' ? (
                <ObjectiveIcon explode={kind === 'explode'} size={size} />
              ) : (
                <EliminationIcon death={kind === 'death'} size={size} />
              )}
            </button>
          </React.Fragment>
        );
      })}
    </>
  );
});

export function TimeRuler({ timeline, tick, cut, items, list, highlighted, busy, inspect, seek, setCut }: Props) {
  const l = usePovLabel();
  const { rounds, tickrate: rate, tickCount: total } = timeline;
  const [whole, setWhole] = useState(false);
  const [zoom, setZoom] = useState<{ factor: number; center: number; at?: number }>({ factor: 1, center: 0 });
  const [hover, setHover] = useState<number>();
  const [chooseRound, setChooseRound] = useState(false);
  const [width, setWidth] = useState(1024);
  const currentRound = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const index = roundIndex(timeline, tick);
  const round = rounds[index];
  const { start, end } = viewBounds(timeline, tick, 1, 0, whole);
  const limit = maximumZoom(end - start, rate);
  const scale = Math.min(zoom.factor, limit);
  const factorLabel = Number(scale.toFixed(scale < 10 ? 2 : scale < 100 ? 1 : 0));
  const view = viewBounds(timeline, tick, scale, zoom.center, whole, zoom.at !== tick);
  const { lo, hi } = view;
  const inView = tick >= lo && tick <= hi;
  const wheelDelta = useRef(0);
  const changeScale = (factor: number, anchor?: number, fraction?: number) => {
    const next = Math.min(limit, Math.max(1, factor));
    const center = anchor === undefined ? (inView ? tick : (lo + hi) / 2) : zoomAround(view, next, anchor, fraction);
    setZoom({ factor: next, center, at: tick });
    setHover(undefined);
    inspect();
  };
  const panTo = (center: number) => {
    const half = (hi - lo) / 2;
    setZoom({ factor: scale, center: Math.max(start + half, Math.min(end - half, center)), at: tick });
    setHover(undefined);
    inspect();
  };
  const pointer = (x: number) => {
    const box = rail.current!.getBoundingClientRect();
    const a = drag.current?.lo ?? lo;
    const b = drag.current?.hi ?? hi;
    return Math.round(a + Math.max(0, Math.min(1, (x - box.left) / Math.max(1, box.width))) * (b - a));
  };
  const wheel = useEffectEvent((event: WheelEvent) => {
    if (busy || drag.current || !rail.current || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
    const delta =
      (horizontal ? event.deltaX : event.deltaY) * (event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? width : 1);
    if (horizontal || event.shiftKey) {
      if (scale > 1) panTo((lo + hi) / 2 + (delta * (hi - lo)) / width);
      return;
    }
    if (delta * wheelDelta.current < 0) wheelDelta.current = 0;
    wheelDelta.current += delta;
    if (Math.abs(wheelDelta.current) < (event.ctrlKey ? 4 : 40)) return;
    wheelDelta.current = 0;
    const factor = delta < 0 ? scale * 2 : scale / 2;
    if ((factor < 1 && scale === 1) || (factor > limit && scale === limit)) return;
    const marker = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-event-tick]') : null;
    const box = rail.current.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width)));
    const anchor = marker ? Number(marker.dataset.eventTick) : lo + fraction * (hi - lo);
    changeScale(factor, anchor, fraction);
  });
  const shortcuts = useEffectEvent((e: KeyboardEvent) => {
    if (
      busy ||
      e.defaultPrevented ||
      e.isComposing ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      document.querySelector('dialog[open]') ||
      (e.target instanceof Element &&
        e.target.closest('input:not([type=range]),select,textarea,[contenteditable=true]'))
    )
      return;
    if (e.key === '+' || e.key === '=') changeScale(scale * 2);
    else if (e.key === '-') changeScale(scale / 2);
    else if (e.key === '0') changeScale(1);
    else return;
    e.preventDefault();
  });
  useEffect(() => {
    const el = rail.current;
    const onWheel = (event: WheelEvent) => wheel(event);
    const onKey = (event: KeyboardEvent) => shortcuts(event);
    el?.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    return () => {
      el?.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
  const at = (value: number) => formatTime(value, rate);
  const pct = (value: number) => (100 * (value - lo)) / (hi - lo) + '%';
  const popupLeft = (value: number, margin: number) =>
    Math.max(margin, Math.min(width - margin, ((value - lo) * width) / (hi - lo)));
  const labels = useMemo(() => timeScale(lo, hi, rate, width), [lo, hi, rate, width]);
  const source = whole ? items : list;
  const counts = useMemo(() => roundScores(items, cut.player), [items, cut.player]);
  const layout = useMemo(() => laneMarkers(source, lo, hi, width, whole, scale), [source, lo, hi, width, whole, scale]);
  const { compact, railY, height } = layout;
  const sections = useMemo(
    () => (whole ? roundSections(timeline, lo, hi, width, index) : []),
    [whole, timeline, lo, hi, width, index],
  );
  const recent = list.findLast((e) => e.tick <= tick && isTimelineEvent(e));
  const focus = highlighted && isTimelineEvent(highlighted) ? highlighted : recent;
  const profile = timeline.players.find((p) => p.steamId === cut.player);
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
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const value = pointer(e.clientX);
    const onMarker = (e.target as HTMLElement).closest('button,[data-dot]');
    setHover(!d && onMarker ? undefined : value);
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (Math.abs(e.clientX - d.startX) > 3) d.moving = true;
    if (!d.moving) return;
    if (d.pan) {
      panTo((d.lo + d.hi) / 2 - ((e.clientX - d.startX) * (d.hi - d.lo)) / width);
      return;
    }
    if (!d.scrub) {
      if (d.edge && d.single) setCut({ ...cut, [d.edge]: value });
      else if (d.anchor !== value) setCut({ ...cut, start: Math.min(d.anchor, value), end: Math.max(d.anchor, value) });
    }
    seek(value);
  };
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const element = e.target as HTMLElement;
    const pan = e.button === 1 && scale > 1;
    if (busy || drag.current || (!pan && (e.button !== 0 || element.closest('button'))) || !e.isPrimary) return;
    if (pan) e.preventDefault();
    const value = element.dataset.dot === undefined ? pointer(e.clientX) : Number(element.dataset.dot);
    const edge = element.dataset.edge as 'start' | 'end' | undefined;
    const scrub = element.dataset.scrub !== undefined;
    drag.current = {
      anchor: edge === 'start' ? cut.end : edge === 'end' ? cut.start : value,
      startX: e.clientX,
      moving: false,
      scrub,
      pan,
      single: cut.end <= cut.start,
      edge,
      lo,
      hi,
    };
    inspect();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (!pan) seek(edge ? cut[edge] : scrub ? tick : value);
  };
  const visibleStart = Math.max(lo, cut.start);
  const visibleEnd = Math.min(hi, cut.end);
  const showRounds = () => {
    seek(tick);
    setChooseRound(true);
  };
  return (
    <>
      <div className="round-nav">
        <button
          onClick={() => goRound(index - 1)}
          disabled={index === 0}
          title={l('prevRound')}
          aria-label={l('prevRound')}
        >
          <StudioIcon name="left" size={17} />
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
        <button
          disabled={index >= rounds.length - 1}
          onClick={() => goRound(index + 1)}
          aria-label={l('nextRound')}
          title={l('nextRound')}
        >
          <StudioIcon name="right" size={17} />
        </button>
        {!inView && (
          <button data-recenter="" aria-label={l('locateTime')} title={l('locateTime')} onClick={() => panTo(tick)}>
            <StudioIcon name="focus" size={18} />
          </button>
        )}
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
            onClick={() => changeScale(scale / 2)}
            disabled={scale === 1}
            title={l('zoomOut')}
            aria-label={l('zoomOut')}
          >
            <StudioIcon name="minus" size={16} />
          </button>
          <input
            type="range"
            min={0}
            max={Math.log2(limit)}
            step={0.125}
            value={Math.log2(scale)}
            aria-label={l('timelineZoom')}
            aria-valuetext={factorLabel + '×'}
            disabled={limit === 1}
            style={{ backgroundSize: (Math.log2(scale) * 100) / Math.max(1, Math.log2(limit)) + '% 2px' }}
            onChange={(e) => changeScale(2 ** Number(e.target.value))}
          />
          <button
            onClick={() => changeScale(scale * 2)}
            disabled={scale >= limit}
            title={l('center')}
            aria-label={l('center')}
          >
            <StudioIcon name="add" size={16} />
          </button>
          <button
            data-factor=""
            disabled={scale === 1}
            onClick={() => changeScale(1)}
            title={l('restoreZoom')}
            aria-label={l('restoreZoom')}
          >
            {factorLabel}×
          </button>
        </div>
      </div>
      <div
        className="ruler"
        ref={rail}
        data-full={whole}
        data-compact={compact}
        style={{ height, '--rail-y': railY + 'px' } as React.CSSProperties}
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
        {sections.map(({ round: r, start, end, i }) => (
          <i key={r.number} data-grid="" data-active={index === i} style={{ left: start, width: end - start }} />
        ))}
        <div data-line="">
          <div data-played="" style={{ width: pct(Math.min(hi, Math.max(lo, tick))) }} />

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
        <TimelinePins
          layout={layout}
          player={cut.player}
          rate={rate}
          width={width}
          focus={focus}
          inspect={inspect}
          seek={seek}
        />
        {sections.map(
          ({ i, round: r, center, show, short }) =>
            show && (
              <button
                data-round-label=""
                data-short={short}
                key={r.number}
                aria-current={index === i}
                style={{ left: center }}
                aria-label={roundName(r.number, l)}
                onClick={() => {
                  setMode(false);
                  goRound(i);
                }}
              >
                {short ? r.number : roundName(r.number, l)}
              </button>
            ),
        )}
        {inView && (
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
        )}
        {hover !== undefined && hover >= lo && hover <= hi && (
          <>
            <i data-guide="" aria-hidden="true" style={{ left: pct(hover) }} />
            <time data-hover-time="" style={{ left: popupLeft(hover, whole ? 92 : 51) }}>
              {whole && hoverRound && <span>{roundName(hoverRound.number, l)}</span>}
              {at(hover)}
            </time>
          </>
        )}
      </div>
      {chooseRound && (
        <StudioDialog title={l('roundPicker')} close={() => setChooseRound(false)}>
          <div data-round-summary="">
            <span>
              {l('pov')}
              <b>{profile?.name}</b>
            </span>
            <span>
              {rounds.length} {l('round')}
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
                  <EliminationIcon size={15} />
                  {counts.get(r.number)?.kills ?? 0}
                </span>
                <span data-deaths="">
                  <EliminationIcon death={true} size={15} />
                  {counts.get(r.number)?.deaths ?? 0}
                </span>
              </button>
            ))}
          </div>
        </StudioDialog>
      )}
    </>
  );
}
