import React from 'react';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import { formatTime, type ReplayEvent } from 'csdm/common/pov';
import { ObjectiveIcon, EliminationIcon, GameGlyph } from './replay-glyphs';
import { describeEvent, eventAction, eventKind, isWorldEvent, liveEventRange, type Item } from './replay-model';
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
        <ObjectiveIcon kind={e.kind} size={16} />
        {e.site && <span>{e.site}</span>}
      </span>
    );
  const symbol = e.icon && gameIcon(e.icon);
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
  events: Item[];
  player: string;
  rate: number;
  tick: number;
  playing: boolean;
  seek: (tick: number) => void;
  inspect: (event?: Item) => void;
  highlighted?: Item;
};

export function EventFeed({ tick, ...props }: FeedProps) {
  if (!props.events.length) return null;
  const range = liveEventRange(props.events, tick, props.rate);
  return <RoundFeed {...props} {...range} />;
}

type RoundFeedProps = Omit<FeedProps, 'tick'> & ReturnType<typeof liveEventRange>;

// Playback normally changes only the map. Rebuild the notices when the
// visible range changes, without tying CSS transitions to the frame rate.
const RoundFeed = React.memo(function RoundFeed({
  events,
  player,
  rate,
  playing,
  seek,
  inspect,
  highlighted,
  first,
  last,
}: RoundFeedProps) {
  const l = usePovLabel();
  // Keep each event in its round slot. Live rows move up as a group, and
  // travel back to those same slots before the rest of the round appears.
  return (
    <section
      className="event-flash"
      aria-label={l('actions')}
      data-playing={playing}
      data-shifted={first > 0 && first <= last}
      style={{ '--feed-shift': -100 * first + '%', '--feed-count': events.length } as React.CSSProperties}
    >
      {events.map((event, i) => {
        const live = i >= first && i <= last;
        const hidden = playing && !live;
        return (
          <button
            key={event.index}
            type="button"
            data-live={live}
            data-future={i > last}
            data-highlight={highlighted === event}
            aria-current={last === i}
            aria-label={l('jumpEvent') + ' · ' + describeEvent(event, rate, l)}
            inert={hidden}
            onPointerEnter={() => !playing && inspect(event)}
            onPointerLeave={() => inspect()}
            onFocus={() => !playing && inspect(event)}
            onBlur={() => inspect()}
            onClick={() => seek(event.tick)}
          >
            <time>{formatTime(event.tick, rate)}</time>
            <EventNotice event={event} player={player} />
          </button>
        );
      })}
    </section>
  );
});
