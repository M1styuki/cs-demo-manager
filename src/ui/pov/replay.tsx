import React, { useState, useEffect, useRef, useMemo, useEffectEvent } from 'react';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import { formatTime, type Cut, type Timeline } from 'csdm/common/pov';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { usePovLabel } from './use-pov-label';
import { Radar } from './radar';
import { groupItems, roundIndex, labelEvent, viewBounds, describeEvent, type Item } from './replay-model';

type Props = {
  timeline: Timeline;
  cut: Cut;
  setCut: (cut: Cut) => void;
  items: Item[];
  all: boolean;
  toggle: () => void;
  jump?: { tick: number };
  busy: boolean;
};

function useRound(timeline: Timeline, index: number) {
  const client = useWebSocketClient();
  const cache = useRef(new Map<number, Promise<PlayerTimeline[]>>());
  const [retryCount, retry] = useState(0);
  const [loaded, setLoaded] = useState<{ index: number; tracks?: PlayerTimeline[] }>();
  useEffect(() => {
    let active = true;
    const requests = cache.current;
    for (const key of requests.keys()) if (Math.abs(key - index) > 1) requests.delete(key);
    const get = (i: number) => {
      const waiting = requests.get(i);
      if (waiting) return waiting;
      const next = client
        .send({
          name: Message.ReplayRound,
          payload: { checksum: timeline.checksum, roundNumber: timeline.rounds[i].number },
        })
        .then((result) => {
          if ('error' in result) throw new Error(result.error);
          return result.value;
        });
      requests.set(i, next);
      return next;
    };
    if (timeline.rounds[index]) {
      void get(index)
        .then((tracks) => {
          if (!active) return;
          setLoaded({ index, tracks });
          if (timeline.rounds[index + 1]) void get(index + 1).catch(() => requests.delete(index + 1));
        })
        .catch(() => {
          if (!active) return;
          requests.delete(index);
          setLoaded({ index });
        });
    }
    return () => {
      active = false;
    };
  }, [timeline, index, client, retryCount]);
  return {
    tracks: timeline.rounds.length === 0 ? [] : loaded?.index === index ? loaded.tracks : undefined,
    failed: loaded?.index === index && !loaded.tracks,
    retry: () => {
      setLoaded(undefined);
      retry(retryCount + 1);
    },
  };
}

export function Replay({ timeline, cut, setCut, items, all, toggle, jump, busy }: Props) {
  const l = usePovLabel();
  const { tickrate: rate, tickCount: total, rounds } = timeline;
  const [tick, setTick] = useState(() =>
    cut.end > cut.start
      ? cut.start
      : Math.max(0, Math.min(total, rounds[0]?.freezetimeEndTick || rounds[0]?.startTick || 0)),
  );
  const [playing, setPlaying] = useState(false);
  const [restart, setRestart] = useState(0);
  const [limit, setLimit] = useState<number>();
  const [speed, setSpeed] = useState(1);
  const [big, setBig] = useState(false);
  const [zoom, setZoom] = useState({ factor: 1, center: 0 });
  const [hover, setHover] = useState<number>();
  const [width, setWidth] = useState(550);
  const rail = useRef<HTMLDivElement>(null);
  const roundNav = useRef<HTMLDivElement>(null);
  const feed = useRef<HTMLDivElement>(null);
  const drag = useRef<{ anchor: number; startX: number; moving: boolean; lo: number; hi: number } | null>(null);
  const index = roundIndex(timeline, tick);
  const round = rounds[index];
  const { tracks, failed, retry } = useRound(timeline, index);
  const { lo, hi } = viewBounds(timeline, tick, zoom.factor, zoom.center);
  const at = (v: number) => formatTime(v, rate);
  const clamp = (v: number) => Math.max(0, Math.min(total, Math.round(v)));
  const seek = (v: number) => {
    setPlaying(false);
    setLimit(undefined);
    setTick(clamp(v));
  };
  const [previousJump, setPreviousJump] = useState(jump);
  if (previousJump !== jump) {
    setPreviousJump(jump);
    if (jump) seek(jump.tick);
  }
  if (busy && playing) setPlaying(false);
  const end = limit ?? total;
  const preview = () => {
    setRestart((r) => r + 1);
    setTick(cut.start);
    setLimit(cut.end);
    setPlaying(true);
  };
  const play = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (tick >= end) {
      setTick(0);
      setLimit(undefined);
    }
    setPlaying(true);
  };
  const buffering = tracks === undefined && !failed;
  const getTick = useEffectEvent(() => tick);
  const advance = useEffectEvent((elapsed: number) => {
    const next = Math.min(end, clamp(elapsed));
    setTick(next);
    if (next >= end) {
      setPlaying(false);
      setLimit(undefined);
    }
  });
  useEffect(() => {
    if (busy || !playing || buffering) return;
    const onVisibility = () => {
      if (document.hidden) setPlaying(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    let frame = 0;
    let last = performance.now();
    let cursor = 0;
    const loop = (now: number) => {
      cursor += (Math.max(0, now - last) * speed * rate) / 1000;
      last = now;
      applyTick(cursor);
      frame = requestAnimationFrame(loop);
    };
    const origin = getTick();
    const applyTick = (n: number) => advance(origin + n);
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [busy, playing, buffering, speed, rate, index, end, restart]);
  const events = useMemo(() => timeline.events.filter((e) => e.roundNumber === round?.number), [timeline, round]);
  const list = useMemo(() => items.filter((e) => e.roundNumber === round?.number), [items, round]);
  const groups = useMemo(() => groupItems(list, lo, hi, width), [list, lo, hi, width]);
  const recent = list.findLastIndex((e) => e.tick <= tick);
  const prev = items.findLast((e) => e.tick < tick);
  const next = items.find((e) => e.tick > tick);
  useEffect(() => {
    const box = roundNav.current;
    const button = box?.children[index] as HTMLElement | undefined;
    if (box && button) box.scrollLeft = button.offsetLeft - box.clientWidth / 2 + button.offsetWidth / 2;
  }, [index]);
  useEffect(() => {
    const box = feed.current;
    if (!box) return;
    const item = box.children[Math.max(0, recent)] as HTMLElement | undefined;
    box.scrollTop = item ? item.offsetTop - box.clientHeight / 2 + item.offsetHeight / 2 : 0;
  }, [recent, index, all, cut.player]);
  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const mark = (edge: 'start' | 'end') => {
    setPlaying(false);
    setLimit(undefined);
    setCut({ ...cut, [edge]: tick });
  };
  const hotkey = useEffectEvent((e: KeyboardEvent) => {
    if (busy || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || e.isComposing) return;
    if (
      e.target instanceof HTMLElement &&
      e.target.closest('input:not([type=range]),select,textarea,summary,[contenteditable=true]')
    )
      return;
    switch (e.code) {
      case 'Space':
        if (!e.repeat) play();
        break;
      case 'ArrowLeft':
        seek(tick - (e.shiftKey ? 1 : 5 * rate));
        break;
      case 'ArrowRight':
        seek(tick + (e.shiftKey ? 1 : 5 * rate));
        break;
      case 'KeyI':
        mark('start');
        break;
      case 'KeyO':
        mark('end');
        break;
      default:
        return;
    }
    e.preventDefault();
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => hotkey(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pct = (value: number) => (100 * (value - lo)) / (hi - lo) + '%';
  const pointer = (x: number) => {
    const box = rail.current!.getBoundingClientRect();
    const a = drag.current?.lo ?? lo;
    const b = drag.current?.hi ?? hi;
    return clamp(a + Math.max(0, Math.min(1, (x - box.left) / box.width)) * (b - a));
  };
  const goRound = (i: number) => {
    const r = rounds[i];
    if (r) {
      seek(r.freezetimeEndTick > r.startTick && r.freezetimeEndTick < r.endTick ? r.freezetimeEndTick : r.startTick);
      setZoom({ factor: 1, center: r.startTick });
    }
  };
  const phase = round && tick < round.freezetimeEndTick ? 'freeze' : round && tick >= round.endTick ? 'ended' : 'live';
  const kind = (e: Item) => (e.kind === 'kill' && e.victim === cut.player ? 'death' : e.kind);
  const counts = useMemo(() => {
    const map = new Map<number, number>();
    for (const event of items) map.set(event.roundNumber, (map.get(event.roundNumber) ?? 0) + 1);
    return map;
  }, [items]);
  return (
    <div className="replay" data-large={big}>
      <div className="scene">
        <Radar
          timeline={timeline}
          tracks={tracks}
          tick={tick}
          player={cut.player}
          events={events}
          failed={failed}
          retry={retry}
        />
        <div className="event-panel">
          <header>
            <b>{l('actions')}</b>
            <button title={l(all ? 'playerOnly' : 'all')} onClick={toggle}>
              {l(all ? 'all' : 'playerOnly')} ⇄
            </button>
          </header>
          <div ref={feed} className="event-list">
            {!list.length && <p>{l('noEvents')}</p>}
            {list.map((e, i) => (
              <button
                key={e.index}
                data-kind={kind(e)}
                data-active={i === recent}
                title={describeEvent(e, rate, l)}
                onClick={() => seek(e.tick)}
              >
                <time>{at(e.tick)}</time>
                <span>{labelEvent(e, l)}</span>
              </button>
            ))}
          </div>
          <footer>
            <span>
              {round ? 'R' + round.number + ' · ' : ''}
              {l(phase)}
            </span>
            <button onClick={() => setBig(!big)}>{l(big ? 'resetMap' : 'zoomMap')}</button>
          </footer>
        </div>
      </div>
      <div className="transport">
        <button
          onClick={() => prev && seek(prev.tick)}
          disabled={!prev}
          title={l('prevEvent')}
          aria-label={l('prevEvent')}
        >
          │◀
        </button>
        <button className="play" onClick={play} title={l('hotkeys')}>
          {playing ? 'Ⅱ ' : '▶ '}
          {l(playing ? 'stop' : 'play')}
        </button>
        <button
          onClick={() => next && seek(next.tick)}
          disabled={!next}
          title={l('nextEvent')}
          aria-label={l('nextEvent')}
        >
          ▶│
        </button>
        <time>{at(tick)}</time>
        <select aria-label={l('slower')} value={speed} onChange={(e) => setSpeed(+e.target.value)}>
          {[0.25, 0.5, 1, 2, 4, 8].map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <button className="mark" onClick={() => mark('start')}>
          {l('jumpIn')} [I]
        </button>
        <button onClick={() => mark('end')}>{l('jumpOut')} [O]</button>
        <button disabled={cut.end <= cut.start || cut.start < 0 || cut.end > total} onClick={preview}>
          {l('preview')}
        </button>
      </div>
      <div className="round-nav">
        <button disabled={!index} onClick={() => goRound(index - 1)} aria-label={l('prevRound')}>
          ‹
        </button>
        <div ref={roundNav}>
          {rounds.map((r, i) => (
            <button
              key={r.number}
              aria-current={i === index}
              data-selected={
                cut.end > cut.start && cut.end > r.startTick && cut.start < (rounds[i + 1]?.startTick ?? total)
              }
              onClick={() => goRound(i)}
              title={at(r.startTick) + ' – ' + at(r.endTick)}
            >
              <b>{'R' + String(r.number).padStart(2, '0')}</b>
              <small>
                {counts.get(r.number) ?? 0} {l('events')}
              </small>
            </button>
          ))}
        </div>
        <button disabled={index >= rounds.length - 1} onClick={() => goRound(index + 1)} aria-label={l('nextRound')}>
          ›
        </button>
      </div>
      <div className="scale-tools">
        <b>{l('timeline')}</b>
        <span>{l('dragHint')}</span>
        <button onClick={() => setZoom({ factor: 1, center: tick })} disabled={zoom.factor === 1}>
          {l('currentRound')}
        </button>
        <button
          onClick={() => setZoom({ factor: zoom.factor / 2, center: tick })}
          disabled={zoom.factor === 1}
          aria-label={l('zoomOut')}
        >
          −
        </button>
        <button
          onClick={() => setZoom({ factor: zoom.factor * 2, center: tick })}
          disabled={zoom.factor >= 16}
          aria-label={l('center')}
        >
          ＋
        </button>
      </div>
      <input
        type="range"
        min={lo}
        max={hi}
        value={tick}
        step={1}
        aria-label={l('clock')}
        aria-valuetext={at(tick)}
        title={l('clock')}
        onChange={(e) => seek(e.target.valueAsNumber)}
      />
      <div className="time-labels">
        {[0, 1, 2, 3, 4].map((n) => (
          <time key={n}>{at(lo + ((hi - lo) * n) / 4)}</time>
        ))}
      </div>
      <div
        className="ruler"
        ref={rail}
        role="group"
        aria-label={l('clock')}
        onPointerDown={(e) => {
          if (busy || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
          const t = pointer(e.clientX);
          const edge = (e.target as HTMLElement).dataset.edge;
          drag.current = {
            anchor: edge === 'start' ? cut.end : edge === 'end' ? cut.start : t,
            moving: !!edge,
            startX: e.clientX,
            lo,
            hi,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
          seek(t);
        }}
        onPointerMove={(e) => {
          const t = pointer(e.clientX);
          setHover(t);
          const d = drag.current;
          if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          if (Math.abs(e.clientX - d.startX) > 3) d.moving = true;
          if (d.moving && d.anchor !== t) {
            setCut({ ...cut, start: Math.min(d.anchor, t), end: Math.max(d.anchor, t) });
            seek(t);
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
        onPointerLeave={() => setHover(undefined)}
      >
        {round && round.freezetimeEndTick > lo && (
          <div className="freeze" style={{ width: pct(Math.min(hi, round.freezetimeEndTick)) }} title={l('freeze')} />
        )}
        {round && round.endTick < hi && (
          <div className="post" style={{ left: pct(Math.max(lo, round.endTick)) }} title={l('ended')} />
        )}
        {cut.end > cut.start && cut.end >= lo && cut.start <= hi && (
          <>
            <div
              className="span"
              style={{
                left: pct(Math.max(lo, cut.start)),
                width: pct(lo + Math.min(hi, cut.end) - Math.max(lo, cut.start)),
              }}
            />
            {(['start', 'end'] as const).map(
              (edge) =>
                cut[edge] >= lo &&
                cut[edge] <= hi && <i key={edge} data-edge={edge} style={{ left: pct(cut[edge]) }} />,
            )}
          </>
        )}
        {groups.map((group) => {
          const e = group[0];
          const j = group.findIndex((v) => v.tick === tick);
          return (
            <button
              key={e.index}
              data-kind={kind(e)}
              title={group.map((v) => describeEvent(v, rate, l)).join('\n')}
              style={{ left: 'clamp(16px,' + pct(e.tick) + ',calc(100% - 16px))' }}
              onClick={() => seek(group[(j + 1) % group.length].tick)}
            >
              {group.length > 1 ? group.length : l(kind(e))}
            </button>
          );
        })}
        <div className="playhead" style={{ left: pct(tick) }} />
        {hover !== undefined && (
          <time style={{ left: 'clamp(44px,' + pct(hover) + ',calc(100% - 44px))' }}>{at(hover)}</time>
        )}
      </div>
    </div>
  );
}
