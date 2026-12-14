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
  linearZoom,
  selectionView,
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
  children: React.ReactNode;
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

// One tab stop per group keeps long matches navigable. Up and down follow
// chronological order, even when adjacent icons sit on different sides of the rail.
// Left/right remain available for the editor's seek and trim shortcuts.
function browseRail(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) return;
  const selector = target.hasAttribute('data-event-tick') ? '[data-event-tick]' : '[data-round-label]';
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(selector)];
  const at = buttons.indexOf(target);
  if (at < 0) return;
  event.preventDefault();
  const next =
    event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : at + (event.key === 'ArrowUp' ? -1 : 1);
  buttons[next]?.focus({ preventScroll: true });
}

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
  const [focusedPin, setFocusedPin] = useState<Item>();
  const tabPin = markers.find(({ item }) => item === (focusedPin ?? focus)) ?? markers[0];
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
              tabIndex={tabPin?.item === item ? 0 : -1}
              data-own={own}
              data-kind={kind}
              data-lane={row}
              data-current={item === focus}
              data-event-tick={item.tick}
              style={{ left: center, width: Math.max(1, gap - 1), height: step - 1, top: railY + offset(row) }}
              aria-label={describeEvent(item, rate, l)}
              onFocus={() => {
                setFocusedPin(item);
                inspect(item);
              }}
              onBlur={() => {
                setFocusedPin(undefined);
                inspect();
              }}
              onPointerEnter={() => inspect(item)}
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

export function TimeRuler({
  children,
  timeline,
  tick,
  cut,
  items,
  list,
  highlighted,
  busy,
  inspect,
  seek,
  setCut,
}: Props) {
  const l = usePovLabel();
  const { rounds, tickrate: rate, tickCount: total } = timeline;
  const [whole, setWhole] = useState(false);
  const [zoom, setZoom] = useState<{ factor: number; center: number; at?: number }>({ factor: 1, center: 0 });
  const [hover, setHover] = useState<number>();
  const [focusedRound, setFocusedRound] = useState<number>();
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
  const view = viewBounds(timeline, tick, scale, zoom.center, whole, zoom.at !== tick);
  const { lo, hi } = view;
  const inView = tick >= lo && tick <= hi;
  const needsWhole = cut.start < start || cut.end > end;
  const fit = selectionView(needsWhole ? 0 : start, needsWhole ? timeline.tickCount : end, cut.start, cut.end, rate);
  const showView = (next: { factor: number; center: number }) => {
    setZoom({ ...next, at: tick });
    setHover(undefined);
    inspect();
  };
  const stepZoom = (steps: number, fraction?: number, markerTick?: number) => {
    setZoom((previous) => {
      const previousScale = Math.min(limit, previous.factor);
      const factor = linearZoom(previousScale, steps, limit);
      if (factor === previousScale) return previous;
      const bounds = viewBounds(timeline, tick, previousScale, previous.center, whole, previous.at !== tick);
      const currentInView = tick >= bounds.lo && tick <= bounds.hi;
      const center =
        fraction === undefined
          ? currentInView
            ? tick
            : (bounds.lo + bounds.hi) / 2
          : zoomAround(bounds, factor, markerTick ?? bounds.lo + fraction * (bounds.hi - bounds.lo), fraction);
      return { factor, center, at: tick };
    });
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
    if (!delta) return;
    const marker = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-event-tick]') : null;
    const box = rail.current.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - box.left) / Math.max(1, box.width)));
    stepZoom(-delta / (event.ctrlKey ? 18 : 100), fraction, marker ? Number(marker.dataset.eventTick) : undefined);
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
    if (e.key === '+' || e.key === '=') stepZoom(1);
    else if (e.key === '-') stepZoom(-1);
    else if (e.key === '0') showView({ factor: 1, center: tick });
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
  const tabRound = sections.find((s) => s.show && s.i === (focusedRound ?? index)) ?? sections.find((s) => s.show);
  // Staggered icons can be several seconds away from their true position on a dense timeline.
  const preview = highlighted && isTimelineEvent(highlighted) ? highlighted.tick : hover;
  const popupMargin = whole ? 92 : 51;
  const popup =
    preview !== undefined && preview >= lo && preview <= hi
      ? {
          left: popupLeft(preview, popupMargin),
          tick: preview,
          round: whole ? rounds[roundIndex(timeline, preview)] : undefined,
        }
      : undefined;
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
        <div data-nav-rounds="" className="flex items-center">
          <button
            onClick={() => goRound(index - 1)}
            disabled={index === 0}
            data-tip={l('prevRound')}
            aria-label={l('prevRound')}
          >
            <StudioIcon name="left" size={17} />
          </button>
          <button
            data-round-select=""
            onClick={showRounds}
            data-tip={l('roundPicker')}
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
            data-tip={l('nextRound')}
          >
            <StudioIcon name="right" size={17} />
          </button>
          {!inView && (
            <button
              data-recenter=""
              aria-label={l('locateTime')}
              data-tip={l('locateTime')}
              onClick={() => panTo(tick)}
            >
              <StudioIcon name="focus" size={18} />
            </button>
          )}
        </div>
        {children}
        <div data-scope="" className="flex items-center">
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
              onClick={() => stepZoom(-1)}
              disabled={scale <= 1}
              data-tip={l('zoomOut')}
              data-key="−"
              aria-label={l('zoomOut')}
            >
              <StudioIcon name="zoomOut" size={17} />
            </button>
            <button
              onClick={() => stepZoom(1)}
              disabled={scale >= limit}
              data-tip={l('center')}
              data-key="+"
              aria-label={l('center')}
            >
              <StudioIcon name="zoomIn" size={17} />
            </button>
            <button
              data-fit-cut=""
              onClick={() => {
                if (fit) {
                  if (needsWhole) setWhole(true);
                  showView(fit);
                }
              }}
              disabled={!fit}
              data-tip={l('zoom')}
              aria-label={l('zoom')}
            >
              <StudioIcon name="fitCut" size={17} />
            </button>
            <button
              data-reset-zoom=""
              disabled={scale === 1}
              onClick={() => showView({ factor: 1, center: tick })}
              data-tip={l('restoreZoom')}
              data-key="0"
              aria-label={l('restoreZoom')}
            >
              <StudioIcon name="fit" size={17} />
            </button>
          </div>
        </div>
      </div>
      <div
        className="ruler"
        ref={rail}
        data-full={whole}
        data-zoomed={scale > 1}
        data-view-start={lo}
        data-view-end={hi}
        data-compact={compact}
        style={{ height, '--rail-y': railY + 'px' } as React.CSSProperties}
        onKeyDown={browseRail}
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
            // Hide the entire timestamp if the preview covers any part of it.
            const clear = !popup || Math.abs(popup.left - edge) > popupMargin + label.length * (align ? 8 : 4);
            return (
              <i key={value} style={{ left: pct(value) }} data-major={!!label}>
                {label && clear && <time data-align={align}>{label}</time>}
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
                tabIndex={tabRound?.i === i ? 0 : -1}
                onFocus={() => setFocusedRound(i)}
                onBlur={() => setFocusedRound(undefined)}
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
        {popup && (
          <>
            <i data-guide="" aria-hidden="true" style={{ left: pct(popup.tick) }} />
            <time data-hover-time="" style={{ left: popup.left }}>
              {popup.round && <span>{roundName(popup.round.number, l)}</span>}
              {at(popup.tick)}
            </time>
          </>
        )}
      </div>
      {chooseRound && (
        <StudioDialog icon="grid" title={l('roundPicker')} close={() => setChooseRound(false)}>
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
            {rounds.map((r, i) => {
              const { kills, deaths } = counts.get(r.number) ?? { kills: 0, deaths: 0 };
              return (
                <button
                  data-multi={kills >= 3}
                  aria-label={[roundName(r.number, l), kills + ' ' + l('kills'), deaths + ' ' + l('deaths')].join(
                    ' · ',
                  )}
                  key={r.number}
                  ref={i === index ? currentRound : undefined}
                  aria-current={i === index}
                  onClick={() => goRound(i)}
                  title={roundName(r.number, l) + ' · ' + at(r.startTick) + ' – ' + at(r.endTick)}
                >
                  <strong>{roundName(r.number, l)}</strong>
                  <time>{at(r.startTick).slice(0, -4)}</time>
                  <span data-kills={kills > 0}>
                    {Array.from({ length: Math.min(kills, 5) }, (_, n) => (
                      <EliminationIcon key={n} size={14} />
                    ))}
                    {kills > 5 && <>+{kills - 5}</>}
                  </span>
                  <span data-deaths="">{deaths > 0 && <EliminationIcon death={true} size={14} />}</span>
                </button>
              );
            })}
          </div>
        </StudioDialog>
      )}
    </>
  );
}
