import React, { useMemo, useState, useRef, useLayoutEffect } from 'react';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import type { ReplayEvent, ReplayActions, Timeline } from 'csdm/common/pov';
import { Game, TeamNumber } from 'csdm/common/types/counter-strike';
import { useSelector } from 'csdm/ui/store/use-selector';
import { getPlayersPositionsAtTick } from 'csdm/ui/match/viewer-2d/players-timelines';
import { findLastIndexAtOrBeforeTick } from 'csdm/common/array/find-last-index-at-or-before-tick';
import { assetUrl } from './asset-url';
import { PlayerRoster } from './player-roster';
import { ReplayTools, StudioIcon } from './studio-controls';
import { usePovLabel } from './use-pov-label';
import { EventNotice } from './event-feed';
import { roundName, replayPositionTick, deathsAtTick, teamOrder } from './replay-model';
import { indexActions, shotsAt, mapProjection } from './replay-actions';
import { RadarField } from './radar-field';
import { combatIndex, combatAt } from './radar-combat';
import { UtilitySymbol } from './replay-glyphs';

type Props = {
  timeline: Timeline;
  defaultPlayer: string;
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
  defaultPlayer,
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
  const tools = React.useContext(ReplayTools);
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
  const battle = useMemo(
    () => combatIndex(actions, tracks, roundEvents, timeline.tickrate),
    [actions, tracks, roundEvents, timeline.tickrate],
  );
  const combat = combatAt(battle, tick);
  const pulses = shotsAt(actionIndex, tick);
  // Number players in the same order as the roster, including after a side swap.
  const { roster, teams } = useMemo(() => {
    const rows = (tracks ?? []).flatMap(({ states }) => {
      const first = states.find((s) => s.side === TeamNumber.CT || s.side === TeamNumber.T);
      return first ? [{ id: first.playerSteamId, side: first.side, states }] : [];
    });
    const teams = teamOrder(round?.playerSides?.[defaultPlayer] ?? rows.find((r) => r.id === defaultPlayer)?.side);
    rows.sort((a, b) => teams.indexOf(a.side) - teams.indexOf(b.side) || a.id.localeCompare(b.id));
    const roster = rows.map(({ states, id }, i) => ({
      states,
      number: i + 1,
      id,
      selectable: timeline.players.some((p) => p.steamId === id),
    }));
    return { roster, teams };
  }, [tracks, timeline.players, defaultPlayer, round]);
  const deaths = deathsAtTick(roundEvents, tick);
  const members = roster.map(({ states, ...row }) => {
    const snapshot = states[findLastIndexAtOrBeforeTick(states, tick)] ?? states[0];
    const damage = combat.loss.get(row.id);
    const state =
      damage && damage.tick > snapshot.tick && snapshot.isAlive
        ? { ...snapshot, health: damage.after, isAlive: damage.after > 0 }
        : snapshot;
    const killed = deaths.get(row.id);
    const history = actions?.scores?.[row.id];
    return {
      ...row,
      fadingHealth: combat.fadingHealth.get(row.id),
      score: history?.[findLastIndexAtOrBeforeTick(history, tick)],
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
      <PlayerRoster
        teams={teams}
        members={members}
        pulses={pulses}
        player={player}
        hovered={hovered}
        hover={setHovered}
        choose={choose}
      />
      <div className="radar" aria-label={l('replay')}>
        <div data-board="" ref={board}>
          {path && !broken && (
            <img alt="" src={assetUrl(path)} width={1000} height={1000} onError={() => setBroken(true)} />
          )}
          <RadarField
            mapName={timeline.mapName}
            positions={sorted}
            roster={members}
            tick={tick}
            index={actionIndex}
            pulses={pulses}
            combat={combat}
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
        <div data-map-tools="" className="drag">
          <div data-phase={phase}>
            {round && <b>{roundName(round.number, l)}</b>}
            <span>{l(phase)}</span>
          </div>
          {tools.demo}
          <div className="legend">
            {tools.shortcuts}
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
        {(legend || notices.length > 0) && (
          <div data-map-overlays="">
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
            {notices.length > 0 && (
              <div className="event-flash">
                {notices.map((event, i) => (
                  <EventNotice event={event} player={player} key={event.tick + '-' + i} />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}
