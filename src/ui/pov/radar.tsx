import React, { useMemo, useState, useRef, useLayoutEffect } from 'react';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import type { ReplayEvent, ReplayActions, Timeline } from 'csdm/common/pov';
import { Game, TeamNumber } from 'csdm/common/types/counter-strike';
import { useSelector } from 'csdm/ui/store/use-selector';
import { getPlayersPositionsAtTick } from 'csdm/ui/match/viewer-2d/players-timelines';
import { findLastIndexAtOrBeforeTick } from 'csdm/common/array/find-last-index-at-or-before-tick';
import { assetUrl } from './asset-url';
import { EliminationIcon } from './replay-glyphs';
import { StudioIcon } from './studio-controls';
import { usePovLabel } from './use-pov-label';
import { EventNotice } from './event-feed';
import { roundName, replayPositionTick, deathsAtTick } from './replay-model';
import { indexActions, shotsAt, mapProjection } from './replay-actions';
import { RadarField } from './radar-field';
import { UtilitySymbol } from './replay-glyphs';

type Props = {
  timeline: Timeline;
  tracks: PlayerTimeline[] | undefined;
  actions?: ReplayActions;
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
  actions,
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
  const [legend, setLegend] = useState(false);
  const [width, setWidth] = useState(420);
  const board = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = board.current;
    if (!el) return;
    const measure = () => {
      if (el.clientWidth) setWidth(el.clientWidth);
    };
    measure();
    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(el);
    return () => resizeObserver.disconnect();
  }, []);
  const actionIndex = useMemo(() => indexActions(actions, timeline.tickrate), [actions, timeline.tickrate]);
  const pulses = shotsAt(actionIndex, tick);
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
  const project = useMemo(() => mapProjection(bounds), [bounds]);
  const level = (z: number) => (map?.lowerRadarFilePath && !!low !== z < map.thresholdZ ? 0.25 : 1);
  const notices = large ? events.filter((e) => e.tick <= tick && tick - e.tick < timeline.tickrate * 5).slice(-4) : [];
  const sorted = positions
    .filter((p) => p.isAlive && members.some(({ id, state }) => id === p.playerSteamId && state.isAlive))
    .sort((a, b) => Number(a.playerSteamId === player) - Number(b.playerSteamId === player));
  return (
    <>
      <div data-roster="" aria-label={l('switchView')}>
        {([TeamNumber.CT, TeamNumber.T] as const).map((side) => {
          const team = members.filter((member) => member.state.side === side);
          const ct = side === TeamNumber.CT;
          return (
            <section key={side} data-team={ct ? 'ct' : 't'}>
              <header>
                <h2 className="flex items-center gap-8">
                  <StudioIcon name={ct ? 'defense' : 'attack'} size={17} />
                  {l(ct ? 'ct' : 't')}
                </h2>
                <span title={l('alive')} aria-label={l('alive')}>
                  <b>{team.filter((p) => p.state.isAlive).length}</b> / {team.length}
                </span>
              </header>
              {team.map(({ state, id, number, selectable }) => (
                <button
                  key={number}
                  disabled={!selectable}
                  aria-pressed={player === id}
                  data-alive={state.isAlive}
                  data-shooting={state.isAlive && pulses.has(id)}
                  data-low={state.isAlive && state.health <= 25}
                  data-hover={id === hovered}
                  title={state.playerName}
                  onPointerEnter={() => setHovered(id)}
                  onPointerLeave={() => setHovered('')}
                  onClick={() => choose(id)}
                >
                  <b>{number}</b>
                  <span data-player-name="" className="truncate">
                    {state.playerName}
                  </span>
                  {state.isAlive ? (
                    <time title={l('health')}>{state.health}</time>
                  ) : (
                    <span data-dead="" aria-label={l('died')}>
                      <EliminationIcon death={true} size={14} />
                    </span>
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
      </div>
      <div className="radar" aria-label={l('replay')}>
        <div data-board="" ref={board}>
          {path && !broken && (
            <img alt="" src={assetUrl(path)} width={1000} height={1000} onError={() => setBroken(true)} />
          )}
          <RadarField
            mapName={timeline.mapName}
            positions={sorted}
            roster={roster}
            tick={tick}
            index={actionIndex}
            pulses={pulses}
            events={roundEvents}
            width={width}
            player={player}
            project={project}
            level={level}
            hovered={hovered}
            showNames={showNames}
            hover={setHovered}
          />
        </div>
        <div data-phase={phase}>
          {round && <b>{roundName(round.number, l)}</b>}
          <span>{l(phase)}</span>
        </div>
        <div className="legend">
          {actions === undefined && tracks?.length ? <span data-limited="">{l('limitedReplay')}</span> : null}
          <button
            aria-label={l('mapKey')}
            aria-pressed={legend}
            data-tip={l('mapKey')}
            onClick={() => setLegend(!legend)}
          >
            <StudioIcon name="key" size={17} />
          </button>
          <button
            aria-label={l(showNames ? 'hideNames' : 'showNames')}
            aria-pressed={showNames}
            onClick={() => setShowNames(!showNames)}
            data-tip={l(showNames ? 'hideNames' : 'showNames')}
          >
            <StudioIcon name="names" size={18} />
          </button>
          <button
            onClick={resize}
            data-tip={l(large ? 'resetMap' : 'zoomMap')}
            aria-label={l(large ? 'resetMap' : 'zoomMap')}
          >
            <StudioIcon name={large ? 'shrink' : 'expand'} size={17} />
          </button>
        </div>
        {legend && (
          <div data-map-key="">
            <span>
              <StudioIcon name="burst" size={17} />
              {l('shooting')}
            </span>
            {(['smoke', 'flash', 'frag', 'fire', 'decoy'] as const).map((kind) => (
              <span key={kind}>
                <svg viewBox="-9 -9 18 18" width="18" height="18" aria-hidden="true">
                  <UtilitySymbol kind={kind} />
                </svg>
                {l(kind)}
              </span>
            ))}
          </div>
        )}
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
