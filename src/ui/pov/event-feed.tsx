import React, { useEffect, useRef } from 'react';
import { TeamNumber, WeaponName } from 'csdm/common/types/counter-strike';
import { formatTime, type ReplayEvent } from 'csdm/common/pov';
import { ObjectiveIcon, EliminationIcon, GameGlyph } from './replay-glyphs';
import { StudioIcon } from './studio-controls';
import { describeEvent, eventAction, eventKind, isWorldEvent, type Item } from './replay-model';
import { usePovLabel } from './use-pov-label';

import { gameIcon } from './game-icons';

type NoticeProps = { event: ReplayEvent; player: string };

function side(team?: TeamNumber) {
  return team === TeamNumber.CT ? 'ct' : team === TeamNumber.T ? 't' : undefined;
}

export function EventNotice({ event: e, player }: NoticeProps) {
  const l = usePovLabel();
  if (e.kind !== 'kill')
    return (
      <span data-notice="" data-kind={e.kind} aria-label={eventAction(e, l)}>
        {e.name && (
          <b data-tip="" data-team={e.kind === 'defuse' ? 'ct' : 't'} data-pov={e.player === player}>
            {e.name}
          </b>
        )}
        {e.kind === 'defuse' ? (
          <GameGlyph name={WeaponName.DefuseKit} size={16} />
        ) : (
          <ObjectiveIcon explode={e.kind === 'explode'} size={16} />
        )}
        {e.site && <span>{e.site}</span>}
      </span>
    );
  const symbol = (e.icon && gameIcon(e.icon)) || gameIcon('elimination');
  return (
    <span data-notice="" data-kind={eventKind(e, player)}>
      <span data-attackers="">
        <b data-tip="" data-team={side(e.side)} data-pov={e.player === player}>
          {isWorldEvent(e) ? l('world') : e.name || '—'}
        </b>
        {e.assist && (
          <span data-assist="" data-flash-assist={!!e.flashAssist}>
            <span aria-hidden="true">{'+'}</span>
            {e.flashAssist && (
              <span data-tip={l('flashAssist')} aria-label={l('flashAssist')}>
                <GameGlyph name="flashbang-assist" size={15} />
              </span>
            )}
            <b
              data-tip=""
              data-helper=""
              data-team={side(e.assistSide) ?? side(e.side)}
              data-pov={e.assister === player}
            >
              {e.assist}
            </b>
          </span>
        )}
      </span>
      <span data-method="" aria-label={eventAction(e, l)}>
        {symbol ? <img alt="" src={symbol} /> : <EliminationIcon size={16} />}
        {e.headshot && <img src={gameIcon('headshot')} alt={l('hs')} />}
      </span>
      <b data-tip="" data-team={side(e.victimSide)} data-pov={e.victim === player}>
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
        <button data-pick="" aria-label={l('moreEvents')} onClick={() => pick(detail)} data-tip={l('moreEvents')}>
          <StudioIcon name="clip" size={17} />
        </button>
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
    </section>
  );
}
