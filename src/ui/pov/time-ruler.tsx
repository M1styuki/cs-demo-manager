import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useEffectEvent } from 'react';
import { formatTime, type Cut, type Timeline } from 'csdm/common/pov';
import { usePovLabel } from './use-pov-label';
import { useTimelineView } from './use-timeline-view';
import { StudioDialog, StudioIcon } from './studio-controls';
import { EliminationIcon, ObjectiveIcon } from './replay-glyphs';
import {
  clusterView,
  describeEvent,
  laneMarkers,
  roundResult,
  roundWinner,
  roundView,
  selectionView,
  roundScores,
  roundIndex,
  roundName,
  roundSections,
  timeScale,
  type Item,
} from './replay-model';

type Props = {
  children: React.ReactNode;
  timeline: Timeline;
  defaultPlayer: string;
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
  eventIconSize: number;
  layout: ReturnType<typeof laneMarkers>;
  player: string;
  rate: number;
  width: number;
  focus?: Item;
  inspect: Props['inspect'];
  seek: Props['seek'];
  expand: (members: Item[]) => void;
};

// One tab stop per group keeps long matches navigable. Up and down follow
// chronological order, even when adjacent icons sit on different sides of the rail.
// Left/right remain available for the editor's seek and trim shortcuts.
function browseRail(event: React.KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) return;
  const selector = target.hasAttribute('data-member-tick')
    ? '[data-member-tick]'
    : target.hasAttribute('data-event-tick')
      ? '[data-event-tick]'
      : '[data-round-label]';
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
  const scope = target.closest('[data-kill-times]') ?? event.currentTarget;
  const buttons = [...scope.querySelectorAll<HTMLButtonElement>(selector)];
  const at = buttons.indexOf(target);
  if (at < 0) return;
  event.preventDefault();
  const next =
    event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : at + (event.key === 'ArrowUp' ? -1 : 1);
  buttons[next]?.focus({ preventScroll: true });
}

// A moving playhead doesn't require re-rendering hundreds of stationary event icons.
const TimelinePins = React.memo(function TimelinePins({
  eventIconSize,
  layout,
  player,
  rate,
  width,
  focus,
  inspect,
  seek,
  expand,
}: PinsProps) {
  const l = usePovLabel();
  const { markers, railY, height } = layout;
  const [focusedPin, setFocusedPin] = useState<Item>();
  const tabPin = markers.find(({ members }) => members.some((m) => m === (focusedPin ?? focus))) ?? markers[0];
  const direction = (lane: 'above' | 'below') => (lane === 'above' ? -1 : 1);
  const distance = (nearRail?: boolean) => (nearRail ? 10 : 20);
  const own = (members: Item[]) => members.every((m) => m.player === player || m.victim === player);
  return (
    <>
      <svg data-stems="" width={width} height={height} aria-hidden="true">
        {markers.map(({ item, anchor, members, kind, lane, nearRail }) => (
          <line
            key={item.index}
            data-kind={kind}
            data-current={members.some((m) => m === focus)}
            data-own={own(members)}
            x1={anchor}
            x2={anchor}
            y1={railY}
            y2={railY + direction(lane) * (distance(nearRail) - eventIconSize / 2)}
          />
        ))}
      </svg>
      {markers.map(({ item, members, kind, anchor, hitWidth, lane, nearRail, countAfter }) => {
        const current = members.some((m) => m === focus);
        const grouped = members.length > 1;
        const y = railY + direction(lane) * distance(nearRail);
        const columns = Math.min(4, members.length);
        const menuWidth = 12 + 88 * columns;
        const menuLeft = Math.max(0, Math.min(width - menuWidth, anchor - menuWidth / 2));
        return (
          <React.Fragment key={item.index}>
            <i
              data-dot={item.tick}
              data-kind={kind}
              data-own={own(members)}
              aria-hidden="true"
              data-is-current={current}
              style={{ left: anchor }}
              onPointerEnter={() => inspect(item)}
              onPointerLeave={() => inspect()}
            />
            <div
              data-marker-block=""
              data-own={own(members)}
              data-kind={kind}
              data-current={current}
              onPointerLeave={() => inspect()}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) {
                  setFocusedPin(undefined);
                  inspect();
                }
              }}
            >
              <button
                data-caption=""
                tabIndex={tabPin?.item === item ? 0 : -1}
                data-own={own(members)}
                data-kind={kind}
                data-lane={lane}
                data-current={current}
                data-event-tick={item.tick}
                data-count={members.length}
                style={{
                  left: anchor,
                  top: y,
                  maxWidth: nearRail ? eventIconSize : hitWidth,
                  maxHeight: nearRail ? eventIconSize : undefined,
                }}
                aria-label={
                  grouped
                    ? [roundName(item.roundNumber, l), members.length + ' ' + l('kills'), l('expandKills')].join(' · ')
                    : describeEvent(item, rate, l)
                }
                onFocus={() => {
                  setFocusedPin(item);
                  inspect(item);
                }}
                onPointerEnter={() => inspect(item)}
                onClick={() => (grouped ? expand(members) : seek(item.tick))}
              >
                {grouped && (
                  <span data-after={countAfter} data-crowded={!!hitWidth}>
                    {members.length}
                  </span>
                )}
                {kind !== 'kill' && kind !== 'death' ? (
                  <ObjectiveIcon kind={kind} size={eventIconSize} />
                ) : (
                  <EliminationIcon death={kind === 'death'} size={eventIconSize} />
                )}
              </button>
              {grouped && (
                <div
                  data-kill-times=""
                  style={
                    {
                      width: menuWidth,
                      left: menuLeft,
                      '--pin-x': anchor - menuLeft + 'px',
                      top: y - 8,
                      gridTemplateColumns: 'repeat(' + columns + ',1fr)',
                    } as React.CSSProperties
                  }
                >
                  {members.map((member) => (
                    <button
                      key={member.index}
                      data-member-tick={member.tick}
                      data-own={member.player === player}
                      aria-label={describeEvent(member, rate, l)}
                      onFocus={() => inspect(member)}
                      onPointerEnter={() => inspect(member)}
                      onClick={() => seek(member.tick)}
                    >
                      <EliminationIcon size={eventIconSize} />
                      <time>{formatTime(member.tick, rate)}</time>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </React.Fragment>
        );
      })}
    </>
  );
});

export function TimeRuler({
  children,
  timeline,
  defaultPlayer,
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
  const view = useTimelineView(timeline, tick);
  const { lo, hi, scale, limit } = view;
  // Only zoom scales the symbols. Grouping and local crowding change hit areas independently.
  const eventIconSize = Math.min(17, 15 + (scale - 1) / 4);
  const [hover, setHover] = useState<number>();
  const [focusedRound, setFocusedRound] = useState<number>();
  const [chooseRound, setChooseRound] = useState(false);
  const [pointedRound, pointRound] = useState<number>();
  const peekId = React.useId();
  const [width, setWidth] = useState(1024);
  const currentRound = useRef<HTMLButtonElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const index = roundIndex(timeline, tick);
  const round = rounds[index];
  const inView = tick >= lo && tick <= hi;
  const fit = selectionView(0, total, cut.start, cut.end, rate);
  const clearPreview = () => {
    pointRound(undefined);
    setHover(undefined);
    inspect();
  };
  const showView = (next: { factor: number; center: number }) => {
    view.frame(next);
    clearPreview();
  };
  const resetView = () => showView({ factor: 1, center: total / 2 });
  const stepZoom = (steps: number, fraction?: number, markerTick?: number) => {
    view.stepBy(steps, fraction, markerTick);
    clearPreview();
  };
  const panTo = (center: number) => {
    view.pan(center);
    clearPreview();
  };
  const pointer = (x: number) => {
    const box = rail.current!.getBoundingClientRect();
    const a = drag.current?.lo ?? lo;
    const b = drag.current?.hi ?? hi;
    const tickAtPointer = a + ((x - box.left) / Math.max(1, box.width)) * (b - a);
    return Math.max(Math.ceil(a), Math.min(Math.floor(b), Math.round(tickAtPointer)));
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
    else if (e.key === '0') resetView();
    else if (e.key === 'Escape' && scale > 1 && !rail.current?.closest('[data-large="true"]')) resetView();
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
  const counts = useMemo(() => roundScores(items, cut.player), [items, cut.player]);
  const layout = useMemo(() => laneMarkers(items, lo, hi, width, cut.player), [items, lo, hi, width, cut.player]);
  // Reserve the preview row even when no player has a multi-kill.
  const labelHeight = 41;
  const { compact, railY, height } = layout;
  const sections = useMemo(() => roundSections(timeline, lo, hi, width), [timeline, lo, hi, width]);
  const tracks = Math.max(1, ...sections.map((s) => s.row + 1));
  const results = useMemo(() => rounds.map((r) => roundResult(r, defaultPlayer)), [rounds, defaultPlayer]);
  const winners = useMemo(() => rounds.map(roundWinner), [rounds]);
  const describeRound = (i: number) => {
    const result = results[i];
    const winner = winners[i];
    return [
      roundName(rounds[i].number, l),
      winner && l(winner === 'ct' ? 'ctWin' : 'tWin'),
      result !== 'unknown' && l(result === 'won' ? 'teamWon' : 'teamLost'),
    ]
      .filter(Boolean)
      .join(' · ');
  };
  const scores = useMemo(
    () => ({ won: results.filter((r) => r === 'won').length, lost: results.filter((r) => r === 'lost').length }),
    [results],
  );
  const previewRound = hover === undefined ? undefined : roundIndex(timeline, hover);
  const peek = busy ? undefined : sections.find((s) => s.i === pointedRound);
  const highlights = peek && counts.get(peek.round.number)?.events;
  const peekColumns = Math.min(Math.max(1, Math.floor(width / 68)), highlights?.length || 2);
  const peekWidth = peekColumns * 68;
  const peekLeft = peek ? Math.max(0, Math.min(width - peekWidth, peek.center - peekWidth / 2)) : 0;
  const recent = list.findLast((e) => e.tick <= tick);
  const focus = highlighted ?? recent;
  const profile = timeline.players.find((p) => p.steamId === cut.player);
  const tabRound = sections.find((s) => s.i === (focusedRound ?? index)) ?? sections[0];
  const groupPreview =
    highlighted && layout.markers.some((m) => m.members.length > 1 && m.members.includes(highlighted));
  const preview = highlighted?.tick ?? hover;
  const popupMargin = sections.length > 1 ? 92 : 51;
  const popup =
    !groupPreview && preview !== undefined && preview >= lo && preview <= hi
      ? {
          left: popupLeft(preview, popupMargin),
          tick: preview,
          round: sections.length > 1 ? rounds[roundIndex(timeline, preview)] : undefined,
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
  const goRound = (i: number, toggle = false) => {
    const r = rounds[i];
    const target = roundView(timeline, i);
    if (!r || !target) return;
    if (
      toggle &&
      i === index &&
      Math.abs(total / target.factor - (hi - lo)) < 2 &&
      Math.abs((hi + lo) / 2 - target.center) < 2
    ) {
      resetView();
      return;
    }
    const live =
      r.freezetimeEndTick > r.startTick && r.freezetimeEndTick < r.endTick ? r.freezetimeEndTick : r.startTick;
    const next = i === index && inView ? tick : live;
    seek(next);
    view.frame(target, next);
    clearPreview();
    setChooseRound(false);
  };
  // Keep the pin layer memoized while the playback clock advances.
  const viewRef = useRef(view);
  useLayoutEffect(() => {
    viewRef.current = view;
  }, [view]);
  const expand = React.useCallback(
    (members: Item[]) => {
      const first = members[0].tick;
      const target = clusterView(timeline, members, width);
      seek(first);
      if (target.factor > viewRef.current.scale) viewRef.current.frame(target, first);
      pointRound(undefined);
      setHover(undefined);
      inspect();
    },
    [timeline, width, seek, inspect],
  );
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
    if (
      busy ||
      drag.current ||
      (!pan && (e.button !== 0 || element.closest('button,[data-kill-times]'))) ||
      !e.isPrimary
    )
      return;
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
          {scores.won + scores.lost > 0 && (
            <div data-score="" role="group" aria-label={l('roundResult')}>
              <span data-result="won" aria-label={l('won') + ' ' + scores.won} data-tip={l('teamWon')}>
                <StudioIcon name="check" size={15} />
                {scores.won}
              </span>
              <span data-result="lost" aria-label={l('lost') + ' ' + scores.lost} data-tip={l('teamLost')}>
                <StudioIcon name="close" size={15} />
                {scores.lost}
              </span>
            </div>
          )}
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
              onClick={resetView}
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
        data-full={scale === 1}
        data-zoomed={scale > 1}
        data-view-start={lo}
        data-view-end={hi}
        data-compact={compact}
        style={
          {
            '--rail-y': railY + 'px',
            '--symbol-size': eventIconSize + 'px',
            '--label-height': labelHeight + 'px',
          } as React.CSSProperties
        }
        onPointerDownCapture={view.stop}
        onKeyDown={browseRail}
        onPointerDown={down}
        onPointerMove={move}
        onLostPointerCapture={() => {
          drag.current = null;
          setHover(undefined);
        }}
        onPointerLeave={() => {
          setHover(undefined);
          pointRound(undefined);
        }}
        role="group"
        aria-label={l('clock')}
      >
        <div data-round-header="" style={{ height: tracks * labelHeight }}>
          {sections.map(({ i, round: r, center, labelStart, labelEnd, row }) => {
            const result = results[i];
            const kills = counts.get(r.number)?.kills ?? 0;
            return (
              <button
                key={r.number}
                data-round-label=""
                data-roomy={labelEnd - labelStart > 115}
                data-narrow={labelEnd - labelStart < 23}
                data-result={result}
                tabIndex={tabRound?.i === i ? 0 : -1}
                aria-describedby={peek?.i === i ? peekId : undefined}
                onFocus={(e) => {
                  setFocusedRound(i);
                  if (e.currentTarget.matches(':focus-visible')) pointRound(i);
                }}
                onBlur={() => {
                  setFocusedRound(undefined);
                  pointRound((prev) => (prev === i ? undefined : prev));
                }}
                onPointerEnter={() => {
                  setHover(undefined);
                  pointRound(i);
                }}
                onPointerLeave={() => pointRound(undefined)}
                data-pointed={(pointedRound ?? previewRound) === i}
                aria-current={index === i}
                style={{
                  left: labelStart,
                  width: labelEnd - labelStart,
                  top: row * labelHeight,
                }}
                aria-label={[describeRound(i), kills >= 3 && kills + ' ' + l('kills')].filter(Boolean).join(' · ')}
                onClick={() => goRound(i, true)}
              >
                {r.number}
                {kills >= 3 && (
                  <span
                    data-multikill={kills}
                    aria-hidden="true"
                    hidden={peek?.row === row && center >= peekLeft - 12 && center <= peekLeft + peekWidth + 12}
                  >
                    {kills}
                    <EliminationIcon size={eventIconSize} />
                  </span>
                )}
              </button>
            );
          })}
          {peek && (
            <div
              role="tooltip"
              id={peekId}
              data-round-peek=""
              style={{
                width: peekWidth,
                gridTemplateColumns: 'repeat(' + peekColumns + ', 1fr)',
                left: peekLeft,
                top: peek.row * labelHeight,
              }}
            >
              {highlights?.length
                ? highlights.map(({ tick: stamp, death }, n) => (
                    <time
                      key={n}
                      data-kind={death ? 'death' : 'kill'}
                      aria-label={l(death ? 'died' : 'kill') + ' ' + at(stamp)}
                    >
                      <EliminationIcon death={death} size={eventIconSize} />
                      {at(stamp).slice(0, -4)}
                    </time>
                  ))
                : [false, true].map((death) => (
                    <span key={String(death)} aria-label={'0 ' + l(death ? 'deaths' : 'kills')}>
                      <EliminationIcon death={death} size={eventIconSize} />0
                    </span>
                  ))}
            </div>
          )}
        </div>
        <div data-track="" style={{ height }}>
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
            <i
              key={r.number}
              data-grid=""
              data-winner={results[i] === 'unknown' ? undefined : winners[i]}
              aria-hidden="true"
              data-active={index === i}
              data-result={results[i]}
              data-pointed={(pointedRound ?? previewRound) === i}
              style={{ left: start, width: end - start }}
            >
              <span data-result-bar="" />
            </i>
          ))}
          <div data-line="">
            <div data-played="" style={{ width: pct(Math.min(hi, Math.max(lo, tick))) }} />
            {sections.map(({ round: r, start, end }) => {
              const frozen = Math.max(start, Math.min(end, ((r.freezetimeEndTick - lo) * width) / (hi - lo)));
              const post = Math.max(start, Math.min(end, ((r.endTick - lo) * width) / (hi - lo)));
              return (
                end - start >= 130 && (
                  <React.Fragment key={r.number}>
                    {frozen > start && <div className="freeze" style={{ left: start, width: frozen - start }} />}
                    {post < end && <div className="post" style={{ left: post, width: end - post }} />}
                  </React.Fragment>
                )
              );
            })}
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
            eventIconSize={eventIconSize}
            layout={layout}
            player={cut.player}
            rate={rate}
            width={width}
            focus={focus}
            expand={expand}
            inspect={inspect}
            seek={seek}
          />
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
                  if (e.key === 'Home' || e.key === 'End') seek(e.key === 'Home' ? Math.ceil(lo) : Math.floor(hi));
                  else seek(tick + (e.key === 'ArrowUp' ? 1 : -1));
                }
              }}
            />
          )}
          {!peek && popup && (
            <>
              <i data-guide="" aria-hidden="true" style={{ left: pct(popup.tick) }} />
              <time data-hover-time="" style={{ left: popup.left }}>
                {popup.round && <span>{roundName(popup.round.number, l)}</span>}
                {at(popup.tick)}
              </time>
            </>
          )}
        </div>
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
          <div data-round-choice="" style={{ '--round-count': rounds.length } as React.CSSProperties}>
            {rounds.map((r, i) => {
              const { kills, deaths } = counts.get(r.number) ?? { kills: 0, deaths: 0 };
              return (
                <button
                  data-multi={kills >= 3}
                  data-winner={winners[i]}
                  data-result={results[i]}
                  aria-label={[describeRound(i), kills + ' ' + l('kills'), deaths + ' ' + l('deaths')].join(' · ')}
                  key={r.number}
                  ref={i === index ? currentRound : undefined}
                  aria-current={i === index}
                  onClick={() => goRound(i)}
                  title={describeRound(i) + ' · ' + at(r.startTick) + ' – ' + at(r.endTick)}
                >
                  <strong>
                    {results[i] !== 'unknown' && (
                      <StudioIcon name={results[i] === 'won' ? 'check' : 'close'} size={14} />
                    )}
                    {r.number}
                  </strong>
                  <time>{at(r.startTick).slice(0, -4)}</time>
                  <span data-kills={kills > 0}>
                    {kills >= 3 ? (
                      <>
                        {kills}
                        <EliminationIcon size={eventIconSize} />
                      </>
                    ) : (
                      Array.from({ length: kills }, (_, n) => <EliminationIcon key={n} size={eventIconSize} />)
                    )}
                  </span>
                  <span data-deaths="">{deaths > 0 && <EliminationIcon death={true} size={eventIconSize} />}</span>
                </button>
              );
            })}
          </div>
        </StudioDialog>
      )}
    </>
  );
}
