import React, { useState, useEffect, useRef, useMemo, useEffectEvent, useCallback } from 'react';
import { formatTime, type Cut, type ReplayRound, type Timeline } from 'csdm/common/pov';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { usePovLabel } from './use-pov-label';
import { StudioIcon } from './studio-controls';
import { Radar } from './radar';
import { forPlayer, roundIndex, type Item } from './replay-model';
import { EventFeed } from './event-feed';
import { TimeRuler } from './time-ruler';

type Props = {
  children: (mark: (edge: 'start' | 'end') => void, previewButton: React.ReactNode) => React.ReactNode;
  timeline: Timeline;
  defaultPlayer: string;
  cut: Cut;
  setCut: (cut: Cut) => void;
  items: Item[];
  all: boolean;
  toggle: () => void;
  pick: (event: Item | undefined, round: number | undefined) => void;
  jump?: { tick: number };
  busy: boolean;
  onRoundChange: (index: number) => void;
};

function useRound(timeline: Timeline, index: number) {
  const client = useWebSocketClient();
  const cache = useRef(new Map<number, Promise<ReplayRound>>());
  const [retryCount, retry] = useState(0);
  const [loaded, setLoaded] = useState<{ index: number; data?: ReplayRound }>();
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
        .then((data) => {
          if (!active) return;
          setLoaded({ index, data });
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
    tracks: timeline.rounds.length === 0 ? [] : loaded?.index === index ? loaded.data?.tracks : undefined,
    actions: loaded?.index === index ? loaded.data?.actions : undefined,
    failed: loaded?.index === index && !loaded.data,
    retry: () => {
      setLoaded(undefined);
      retry(retryCount + 1);
    },
  };
}

export function Replay({
  children,
  timeline,
  defaultPlayer,
  cut,
  setCut,
  items,
  all,
  toggle,
  pick,
  jump,
  busy,
  onRoundChange,
}: Props) {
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
  const [highlight, setHighlight] = useState<Item>();
  const index = roundIndex(timeline, tick);
  const round = rounds[index];
  useEffect(() => onRoundChange(index), [index, onRoundChange]);
  const { tracks, actions, failed, retry } = useRound(timeline, index);
  const at = (v: number) => formatTime(v, rate);
  const clamp = (v: number) => Math.max(0, Math.min(total, Math.round(v)));
  const seek = useCallback(
    (v: number) => {
      setPlaying(false);
      setLimit(undefined);
      setTick(Math.max(0, Math.min(total, Math.round(v))));
    },
    [total],
  );
  const [previousJump, setPreviousJump] = useState(jump);
  if (previousJump !== jump) {
    setPreviousJump(jump);
    if (jump) seek(jump.tick);
  }
  if (busy && playing) setPlaying(false);
  if (limit !== undefined && (cut.end !== limit || cut.start >= cut.end)) {
    setPlaying(false);
    setLimit(undefined);
  }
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
  const recent = list.findLastIndex((e) => e.tick <= tick);
  // The event feed includes assists. The ruler remains limited to personal
  // kills, deaths and global bomb events.
  const pins = useMemo(() => (all ? items : items.filter((e) => forPlayer(e, cut.player))), [all, items, cut.player]);
  const prev = pins.findLast((e) => e.tick < tick);
  const next = pins.find((e) => e.tick > tick);
  const mark = (edge: 'start' | 'end') => {
    setPlaying(false);
    setLimit(undefined);
    setCut({ ...cut, [edge]: tick });
  };
  const hotkey = useEffectEvent((e: KeyboardEvent) => {
    if (
      busy ||
      document.querySelector('dialog[open]') ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.defaultPrevented ||
      e.isComposing
    )
      return;
    if (e.target instanceof HTMLElement) {
      if (e.target.matches('input[type=range]')) {
        if (!['Space', 'KeyI', 'KeyO'].includes(e.code)) return;
      } else if (e.target.closest('input,select,textarea,summary,[contenteditable=true]')) return;
    }
    if (e.code === 'Space' && e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible')) return;
    switch (e.code) {
      case 'Escape':
        if (!big) return;
        setBig(false);
        break;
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
  const phase = round && tick < round.freezetimeEndTick ? 'freeze' : round && tick >= round.endTick ? 'ended' : 'live';
  const highlighted = highlight && list.includes(highlight) ? highlight : undefined;
  const transportLabel = l(playing ? 'stop' : 'play');
  const previewing = playing && limit !== undefined;
  const valid = cut.end > cut.start && cut.start >= 0 && cut.end <= total;
  return (
    <div className="replay" data-large={big}>
      <div className="scene">
        <Radar
          timeline={timeline}
          defaultPlayer={defaultPlayer}
          tracks={tracks}
          actions={actions}
          tick={tick}
          player={cut.player}
          events={list}
          roundEvents={events}
          failed={failed}
          retry={retry}
          round={round}
          phase={phase}
          large={big}
          resize={() => {
            setHighlight(undefined);
            setBig(!big);
          }}
          choose={(player) => setCut({ ...cut, player })}
        />
        <EventFeed
          list={list}
          eventCount={events.length}
          player={cut.player}
          rate={rate}
          recent={recent}
          all={all}
          toggle={toggle}
          seek={seek}
          pick={(event) => pick(event, round?.number)}
          highlighted={highlighted}
          inspect={setHighlight}
        />
      </div>
      <div data-edit-deck="">
        <TimeRuler
          timeline={timeline}
          defaultPlayer={defaultPlayer}
          tick={tick}
          cut={cut}
          items={pins}
          list={list}
          highlighted={highlight && items.includes(highlight) ? highlight : undefined}
          busy={busy}
          inspect={setHighlight}
          seek={seek}
          setCut={setCut}
        >
          <div className="transport">
            <div data-playback="">
              <button
                onClick={() => prev && seek(prev.tick)}
                disabled={!prev}
                aria-label={l('prevEvent')}
                data-tip={l('prevEvent')}
              >
                <StudioIcon name="previous" size={17} />
              </button>
              <button
                className="play"
                onClick={play}
                data-tip={transportLabel}
                data-key={l('spaceKey')}
                aria-keyshortcuts="Space"
                aria-label={transportLabel}
              >
                <StudioIcon name={playing ? 'pause' : 'play'} size={17} />
              </button>
              <button
                onClick={() => next && seek(next.tick)}
                disabled={!next}
                aria-label={l('nextEvent')}
                data-tip={l('nextEvent')}
              >
                <StudioIcon name="next" size={17} />
              </button>
            </div>
            <div data-timecode="" data-tip={l('clock')}>
              <time>
                {at(tick).slice(0, -4)}
                <small>{at(tick).slice(-4)}</small>
              </time>
              <span> / {at(total).slice(0, -4)}</span>
            </div>
            <label data-speed="" data-tip={l('slower')}>
              <StudioIcon name="speed" size={15} />
              <select aria-label={l('slower')} value={speed} onChange={(e) => setSpeed(+e.target.value)}>
                {[0.25, 0.5, 1, 2, 4, 8].map((value) => (
                  <option value={value} key={value}>
                    {value}×
                  </option>
                ))}
              </select>
              <StudioIcon name="down" size={13} />
            </label>
          </div>
        </TimeRuler>
      </div>
      {children(
        mark,
        <button
          data-preview=""
          className="pov-button"
          aria-label={l(previewing ? 'previewPlaying' : 'preview')}
          aria-pressed={previewing}
          data-tip={l(previewing ? 'previewPlaying' : valid ? 'preview' : 'selectRange')}
          disabled={!valid && !previewing}
          onClick={() => (previewing ? seek(tick) : preview())}
        >
          <StudioIcon name={previewing ? 'stop' : 'preview'} />
          <span>{l(previewing ? 'previewPlaying' : 'preview')}</span>
        </button>,
      )}
    </div>
  );
}
