/// <reference types="vite-plus/client" />
import React, { useEffect, useRef } from 'react';
import { TeamNumber, WeaponName } from 'csdm/common/types/counter-strike';
import { formatTime, type ReplayEvent } from 'csdm/common/pov';
import { StudioIcon } from './studio-controls';
import { describeEvent, eventAction, eventKind, labelEvent, isWorldEvent, type Item } from './replay-model';
import { usePovLabel } from './use-pov-label';

// Match the Demo's game metadata to the icons already shipped with the viewer.
// Unknown or missing game ids use the plain elimination glyph.
const assets = import.meta.glob<string>(
  ['../icons/weapons/*-icon.svg', '../icons/elimination-icon.svg', '../icons/headshot-icon.svg'],
  { eager: true, import: 'default', query: '?url' },
);
function normalize(value: string) {
  return value.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
}
const symbols = new Map(
  Object.entries(assets).map(([path, url]) => [normalize(path.split('/').at(-1)!.replace('-icon.svg', '')), url]),
);
const icons = new Map(
  Object.entries(WeaponName).map(([id, value]) => [value, symbols.get(normalize(value)) ?? symbols.get(normalize(id))]),
);

type NoticeProps = { event: ReplayEvent; player: string };

function side(team?: TeamNumber) {
  return team === TeamNumber.CT ? 'ct' : team === TeamNumber.T ? 't' : undefined;
}

export function EventNotice({ event: e, player }: NoticeProps) {
  const l = usePovLabel();
  if (e.kind !== 'kill')
    return (
      <span data-notice="" data-kind={e.kind}>
        {e.name && (
          <b data-team={e.kind === 'defuse' ? 'ct' : 't'} data-pov={e.player === player}>
            {e.name}
          </b>
        )}
        <StudioIcon name={e.kind === 'defuse' ? 'check' : e.kind === 'explode' ? 'impact' : 'flag'} size={16} />
        <span>{eventAction(e, l)}</span>
      </span>
    );
  const symbol = (e.icon && icons.get(e.icon)) || symbols.get('elimination');
  return (
    <span data-notice="" data-kind={eventKind(e, player)}>
      <b data-team={side(e.side)} data-pov={e.player === player}>
        {isWorldEvent(e) ? l('world') : e.name || '—'}
      </b>
      {e.assist && (
        <span data-assist="">
          <span aria-hidden="true">{'+'}</span>
          <span data-assist-label="">{l('assist')}</span>
          <b data-helper="" data-team={side(e.assistSide)}>
            {e.assist}
          </b>
        </span>
      )}
      <span data-method="" aria-label={eventAction(e, l)}>
        {symbol ? <img alt="" src={symbol} /> : l('kill')}
        {e.headshot && <img src={symbols.get('headshot')} alt={l('hs')} />}
      </span>
      <b data-team={side(e.victimSide)} data-pov={e.victim === player}>
        {e.victimName || '—'}
      </b>
    </span>
  );
}

type FeedProps = {
  list: Item[];
  eventCount: number;
  player: string;
  rate: number;
  recent: number;
  all: boolean;
  toggle: () => void;
  seek: (tick: number) => void;
  pick: (event?: Item) => void;
  inspect: (event?: Item) => void;
  highlighted?: Item;
};

export function EventFeed({
  list,
  eventCount,
  player,
  rate,
  recent,
  all,
  toggle,
  seek,
  pick,
  inspect,
  highlighted,
}: FeedProps) {
  const l = usePovLabel();
  const feed = useRef<HTMLDivElement>(null);
  const detail = highlighted ?? list[recent] ?? list[0];
  useEffect(() => {
    const box = feed.current;
    if (!box) return;
    const reveal = () => {
      const row = box.children[Math.max(0, recent)] as HTMLElement | undefined;
      if (!row || !row.offsetHeight) return;
      const end = row.offsetTop + row.offsetHeight;
      if (recent < 0) box.scrollTop = 0;
      else if (row.offsetTop < box.scrollTop || end > box.scrollTop + box.clientHeight)
        box.scrollTop = Math.max(0, row.offsetTop - (box.clientHeight - row.offsetHeight) / 2);
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(box);
    return () => observer.disconnect();
  }, [recent, list]);

  return (
    <section className="event-panel" aria-label={l('actions')}>
      <header>
        <h2>
          {l('actions')}
          <small>{list.length}</small>
        </h2>
        <div role="group" aria-label={l('actions')}>
          <button
            aria-pressed={!all}
            title={l('currentPlayerFilter')}
            onClick={() => {
              if (all) toggle();
            }}
          >
            {l('playerOnly')}
          </button>
          <button
            aria-pressed={all}
            onClick={() => {
              if (!all) toggle();
            }}
          >
            {l('all')}
          </button>
        </div>
      </header>
      <div ref={feed} className="event-list" onPointerLeave={() => inspect()}>
        {!list.length && (
          <div data-empty="">
            <StudioIcon name="event" size={29} />
            <p>{l(eventCount ? 'emptyFilter' : 'noRoundEvents')}</p>
            {!all && eventCount > 0 && (
              <button className="pov-link" onClick={toggle}>
                {l('all')} · {eventCount}
              </button>
            )}
          </div>
        )}
        {list.map((event, i) => {
          const title = describeEvent(event, rate, l);
          return (
            <button
              key={event.index}
              title={title}
              aria-label={l('jumpEvent') + ' · ' + title}
              aria-current={recent === i}
              data-highlight={highlighted === event}
              data-kind={eventKind(event, player)}
              data-future={i > recent}
              onPointerEnter={() => inspect(event)}
              onFocus={() => inspect(event)}
              onBlur={() => inspect()}
              onClick={() => seek(event.tick)}
            >
              <time>{formatTime(event.tick, rate).slice(0, -4)}</time>
              <EventNotice event={event} player={player} />
            </button>
          );
        })}
      </div>
      <footer data-kind={detail && eventKind(detail, player)}>
        <div>
          {detail && (
            <>
              <strong>{l(highlighted ? 'chosen' : recent >= 0 ? 'justNow' : 'nextUp')}</strong>
              <time>{formatTime(detail.tick, rate)}</time>
            </>
          )}
          <button className="pov-link" onClick={() => pick(detail)} title={l('useEvent')}>
            <StudioIcon name="clip" size={15} />
            {l('moreEvents')}
          </button>
        </div>
        {detail && <p title={labelEvent(detail, l)}>{labelEvent(detail, l)}</p>}
      </footer>
    </section>
  );
}
