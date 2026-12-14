import React, { useMemo, useState } from 'react';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import type { ReplayEvent, Timeline } from 'csdm/common/pov';
import { Game, TeamNumber } from 'csdm/common/types/counter-strike';
import { useSelector } from 'csdm/ui/store/use-selector';
import { getPlayersPositionsAtTick } from 'csdm/ui/match/viewer-2d/players-timelines';
import { findLastIndexAtOrBeforeTick } from 'csdm/common/array/find-last-index-at-or-before-tick';
import { assetUrl } from './asset-url';
import { StudioIcon } from './studio-controls';
import { usePovLabel } from './use-pov-label';
import { EventNotice } from './event-feed';
import { roundName, placeBadges, placeNames, replayPositionTick, deathsAtTick, isWorldEvent } from './replay-model';

type Props = {
  timeline: Timeline;
  tracks: PlayerTimeline[] | undefined;
  tick: number;
  player: string;
  events: ReplayEvent[];
  roundEvents: ReplayEvent[];
  failed: boolean;
  retry: () => void;
  choose: (player: string) => void;
  large: boolean;
  resize: () => void;
  round: Timeline['rounds'][number] | undefined;
  phase: 'freeze' | 'ended' | 'live';
};

export function Radar({
  timeline,
  tracks,
  tick,
  player,
  events,
  roundEvents,
  failed,
  retry,
  choose,
  large,
  resize,
  round,
  phase,
}: Props) {
  const l = usePovLabel();
  const map = useSelector((s) => s.maps.entities.find((m) => m.game === Game.CS2 && m.name === timeline.mapName));
  const [broken, setBroken] = useState(false);
  const [showNames, setShowNames] = useState(false);
  const [hovered, setHovered] = useState('');
  // Keep numbers stable as players move or leave the radar after a death.
  const roster = useMemo(() => {
    const rows = (tracks ?? []).filter(({ states }) =>
      states.some((s) => s.side === TeamNumber.CT || s.side === TeamNumber.T),
    );
    rows.sort(
      (a, b) =>
        b.states[0].side - a.states[0].side || a.states[0].playerSteamId.localeCompare(b.states[0].playerSteamId),
    );
    return rows.map(({ states }, i) => ({
      states,
      number: i + 1,
      id: states[0].playerSteamId,
      selectable: timeline.players.some((p) => p.steamId === states[0].playerSteamId),
    }));
  }, [tracks, timeline.players]);
  const deaths = deathsAtTick(roundEvents, tick);
  const members = roster.map(({ states, ...row }) => {
    const state = states[findLastIndexAtOrBeforeTick(states, tick)] ?? states[0];
    const killed = deaths.get(row.id);
    return {
      ...row,
      state:
        killed !== undefined && state.isAlive && killed >= state.tick ? { ...state, isAlive: false, health: 0 } : state,
    };
  });
  const lastSample = useMemo(
    () => tracks?.reduce((last, t) => Math.max(last, t.movements.at(-1)?.tick ?? -1), -1),
    [tracks],
  );
  const sampleTick = round ? replayPositionTick(tick, round.endTick, lastSample, timeline.tickrate) : tick;
  const positions = tracks ? getPlayersPositionsAtTick(tracks, sampleTick, Math.ceil(timeline.tickrate / 4)) : [];
  const nobodyAlive = members.length > 0 && members.every(({ state }) => !state.isAlive);
  const current = positions.find((p) => p.playerSteamId === player);
  const low = map?.lowerRadarFilePath && current && current.z < map.thresholdZ;
  const path = low ? map.lowerRadarFilePath : map?.radarFilePath;
  const bounds = useMemo(() => {
    if (map?.radarFilePath && !broken && map.scale > 0)
      return { x: map.posX, y: map.posY, size: map.radarSize * map.scale };
    if (!tracks?.some((t) => t.movements.length)) return { x: 0, y: 0, size: 1000 };
    let x = Infinity,
      y = -Infinity,
      right = -Infinity,
      bottom = Infinity;
    for (const track of tracks ?? [])
      for (const m of track.movements) {
        x = Math.min(x, m.x);
        y = Math.max(y, m.y);
        right = Math.max(right, m.x);
        bottom = Math.min(bottom, m.y);
      }
    return { x: x - 180, y: y + 180, size: Math.max(1, right - x, y - bottom) + 360 };
  }, [tracks, map, broken]);
  const X = (x: number) => ((x - bounds.x) / bounds.size) * 1000;
  const Y = (y: number) => ((bounds.y - y) / bounds.size) * 1000;
  const recent = events.filter((e) => e.tick <= tick && tick - e.tick < timeline.tickrate * 2.5);
  const notices = large ? events.filter((e) => e.tick <= tick && tick - e.tick < timeline.tickrate * 5).slice(-4) : [];
  const sorted = positions
    .filter((p) => p.isAlive && members.some(({ id, state }) => id === p.playerSteamId && state.isAlive))
    .sort((a, b) => Number(a.playerSteamId === player) - Number(b.playerSteamId === player));
  const badges = placeBadges(
    sorted.map((p) => ({
      x: X(p.x),
      y: Y(p.y),
      name: showNames || p.playerSteamId === player || p.playerSteamId === hovered ? p.playerName : '',
      selected: p.playerSteamId === player,
    })),
  );
  const names = placeNames(badges);
  const placed = events.findLast((e) => e.kind !== 'kill' && e.tick <= tick);
  return (
    <>
      <div data-roster="" aria-label={l('switchView')}>
        {([TeamNumber.CT, TeamNumber.T] as const).map((side) => {
          const team = members.filter((member) => member.state.side === side);
          const ct = side === TeamNumber.CT;
          return (
            <section key={side} data-team={ct ? 'ct' : 't'}>
              <header>
                <h2>{l(ct ? 'ct' : 't')}</h2>
                <span title={l('alive')}>
                  {team.filter((p) => p.state.isAlive).length} {l('survivors')}
                </span>
              </header>
              {team.map(({ state, id, number, selectable }) => (
                <button
                  key={number}
                  disabled={!selectable}
                  aria-pressed={player === id}
                  data-alive={state.isAlive}
                  data-low={state.isAlive && state.health <= 25}
                  data-hover={id === hovered}
                  title={state.playerName + ' · ' + l('switchView')}
                  onPointerEnter={() => setHovered(id)}
                  onPointerLeave={() => setHovered('')}
                  onClick={() => choose(id)}
                >
                  <b>{number}</b>
                  <span className="truncate">{state.playerName}</span>
                  {state.isAlive ? (
                    <time title={l('health')}>{state.health}</time>
                  ) : (
                    <span data-dead="">{l('died')}</span>
                  )}
                  {state.isAlive && (
                    <span data-hp="" aria-label={l('health')}>
                      <i style={{ width: Math.min(100, Math.max(0, state.health)) + '%' }} />
                    </span>
                  )}
                </button>
              ))}
            </section>
          );
        })}
        <p>
          <StudioIcon name="focus" size={15} />
          {l('pickName')}
        </p>
      </div>
      <div className="radar" aria-label={l('replay')}>
        <div data-board="">
          {path && !broken && (
            <img alt="" src={assetUrl(path)} width={1000} height={1000} onError={() => setBroken(true)} />
          )}
          <svg viewBox="0 0 1000 1000" role="img" aria-label={timeline.mapName}>
            {placed?.kind === 'plant' && (
              <rect
                x={X(placed.x) - 16}
                y={Y(placed.y) - 16}
                width="32"
                height="32"
                fill="#ff825f"
                stroke="white"
                strokeWidth="5"
              />
            )}
            {recent.map((e, i) => (
              <g key={i} stroke="#ff9788" strokeWidth={6} opacity={1 - (tick - e.tick) / (timeline.tickrate * 3)}>
                {!isWorldEvent(e) && e.fromX !== undefined && e.fromY !== undefined && (
                  <line x1={X(e.fromX)} y1={Y(e.fromY)} x2={X(e.x)} y2={Y(e.y)} strokeDasharray="14 10" />
                )}
                <path transform={'translate(' + X(e.x) + ' ' + Y(e.y) + ')'} d="M-14 -14L14 14M14 -14L-14 14" />
              </g>
            ))}
            {sorted.map((p, i) => {
              const { x, y, selected: pov } = badges[i];
              const color = p.side === TeamNumber.CT ? '#85ccff' : '#ffc46d';
              const dx = X(p.x) - x;
              const dy = Y(p.y) - y;
              return (
                <g
                  key={i}
                  transform={'translate(' + x + ' ' + y + ')'}
                  opacity={map?.lowerRadarFilePath && !!low !== p.z < map.thresholdZ ? 0.38 : 1}
                >
                  {Math.hypot(dx, dy) > 28 && (
                    <>
                      <line x2={dx} y2={dy} stroke={color} strokeWidth={4} />
                      <circle cx={dx} cy={dy} r={6} fill={color} />
                    </>
                  )}
                  <path
                    d="M28 -16L55 0L28 16Z"
                    transform={'rotate(' + -p.yaw + ')'}
                    fill={pov ? '#b9b5ff' : color}
                    stroke="#07121a"
                    strokeWidth="3"
                  />
                </g>
              );
            })}
            {sorted.map((p, i) => {
              const pov = p.playerSteamId === player;
              const highlight = p.playerSteamId === hovered;
              const label = names.get(i);
              const number = roster.find((entry) => entry.id === p.playerSteamId)?.number;
              const color = p.side === TeamNumber.CT ? '#85ccff' : '#ffc46d';
              return (
                <g
                  key={i}
                  transform={'translate(' + badges[i].x + ' ' + badges[i].y + ')'}
                  opacity={map?.lowerRadarFilePath && !!low !== p.z < map.thresholdZ ? 0.38 : 1}
                  onPointerEnter={() => setHovered(p.playerSteamId)}
                  onPointerLeave={() => setHovered('')}
                >
                  <title>{p.playerName + ' · ' + p.health}</title>
                  {label && Math.hypot(label.x, label.y) > 75 && (
                    <line x2={label.x} y2={label.y} stroke={color} strokeWidth={3} opacity={0.68} />
                  )}
                  {(pov || highlight) && (
                    <circle r="39" fill="none" stroke={pov ? '#b9b5ff' : 'white'} strokeWidth="6" />
                  )}
                  <circle r="28" fill={color} stroke="#07121a" strokeWidth="5" />
                  <text
                    y="12"
                    textAnchor="middle"
                    fill="#07121a"
                    fontSize={number && number >= 10 ? 30 : 36}
                    fontWeight="800"
                  >
                    {number}
                  </text>
                  {p.hasBomb && (
                    <rect x="15" y="13" width="19" height="19" rx="4" fill="#ff695c" stroke="#281214" strokeWidth="3" />
                  )}
                  {label && (
                    <text
                      x={label.x}
                      y={label.y + 11}
                      textAnchor="middle"
                      fill={pov ? '#e0dcff' : 'white'}
                      fontSize={pov ? 38 : 32}
                      fontWeight="680"
                      stroke="#08121b"
                      strokeWidth="9"
                      paintOrder="stroke"
                    >
                      {label.caption}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
        <div data-phase="">
          {round && <b>{roundName(round.number, l)}</b>}
          <span>{l(phase)}</span>
        </div>
        <div className="legend">
          <button aria-pressed={showNames} onClick={() => setShowNames(!showNames)} title={l('viewNames')}>
            <StudioIcon name="names" size={16} />
            {l(showNames ? 'hideNames' : 'showNames')}
          </button>
          <button
            onClick={resize}
            title={l(large ? 'resetMap' : 'zoomMap')}
            aria-label={l(large ? 'resetMap' : 'zoomMap')}
          >
            <StudioIcon name={large ? 'shrink' : 'expand'} size={16} />
            {l(large ? 'resetMap' : 'zoomMap')}
          </button>
        </div>
        {(!path || broken) && <small>{l('noMap')}</small>}
        {nobodyAlive ? (
          <div data-sample-info="">{l('noSurvivors')}</div>
        ) : (
          sampleTick !== tick && sorted.length > 0 && <div data-sample-info="">{l('lastPosition')}</div>
        )}
        {!sorted.length && !nobodyAlive && (
          <div className="map-status">
            {failed ? (
              <button onClick={retry}>{l('loadFailed')}</button>
            ) : !tracks ? (
              l('loadingMap')
            ) : tracks.length ? (
              l('noFrame')
            ) : (
              l('noTracks')
            )}
          </div>
        )}
        {notices.length > 0 && (
          <div className="event-flash">
            {notices.map((event, i) => (
              <EventNotice event={event} player={player} key={event.tick + '-' + i} />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
