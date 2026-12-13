import React, { useMemo, useState } from 'react';
import type { PlayerTimeline } from 'csdm/common/types/player-timeline';
import type { ReplayEvent, Timeline } from 'csdm/common/pov';
import { Game, TeamNumber } from 'csdm/common/types/counter-strike';
import { useSelector } from 'csdm/ui/store/use-selector';
import { getPlayersPositionsAtTick } from 'csdm/ui/match/viewer-2d/players-timelines';
import { usePovLabel } from './use-pov-label';
import { labelEvent, placeNames } from './replay-model';

type Props = {
  timeline: Timeline;
  tracks: PlayerTimeline[] | undefined;
  tick: number;
  player: string;
  events: ReplayEvent[];
  failed: boolean;
  retry: () => void;
};

export function Radar({ timeline, tracks, tick, player, events, failed, retry }: Props) {
  const l = usePovLabel();
  const map = useSelector((s) => s.maps.entities.find((m) => m.game === Game.CS2 && m.name === timeline.mapName));
  const [broken, setBroken] = useState(false);
  const positions = tracks ? getPlayersPositionsAtTick(tracks, tick, Math.ceil(timeline.tickrate / 4)) : [];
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
  const latest = recent.at(-1);
  const sorted = positions
    .filter((p) => p.isAlive)
    .sort((a, b) => Number(a.playerSteamId === player) - Number(b.playerSteamId === player));
  const names = placeNames(
    sorted.map((p) => ({ x: X(p.x), y: Y(p.y), name: p.playerName, selected: p.playerSteamId === player })),
  );
  const placed = events.findLast((e) => e.kind !== 'kill' && e.tick <= tick);
  return (
    <div className="radar" aria-label={l('replay')}>
      {path && !broken && (
        <img
          alt=""
          src={
            'file:///' +
            path
              .replaceAll('\\', '/')
              .split('/')
              .map((p, i) => (i === 0 ? p : encodeURIComponent(p)))
              .join('/')
          }
          width={1000}
          height={1000}
          onError={() => setBroken(true)}
        />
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
            {e.fromX !== undefined && e.fromY !== undefined && (
              <line x1={X(e.fromX)} y1={Y(e.fromY)} x2={X(e.x)} y2={Y(e.y)} strokeDasharray="14 10" />
            )}
            <path transform={'translate(' + X(e.x) + ' ' + Y(e.y) + ')'} d="M-14 -14L14 14M14 -14L-14 14" />
          </g>
        ))}
        {sorted.map((p, i) => {
          const label = names.get(i);
          const pov = p.playerSteamId === player;
          const color = p.side === TeamNumber.CT ? '#76caff' : '#ffbd64';
          return (
            <g
              key={i}
              transform={'translate(' + X(p.x) + ' ' + Y(p.y) + ')'}
              opacity={map?.lowerRadarFilePath && !!low !== p.z < map.thresholdZ ? 0.38 : 1}
            >
              {label && Math.hypot(label.x, label.y) > 75 && (
                <line x2={label.x} y2={label.y} stroke={color} strokeWidth={3} opacity={0.68} />
              )}
              <title>{p.playerName + ' · ' + p.health}</title>
              {pov && <circle r="37" fill="#59f5cd35" stroke="#66ffdd" strokeWidth="7" />}
              <path d="M23 -13L52 0L23 13Z" transform={'rotate(' + -p.yaw + ')'} fill={color} />
              <circle r={pov ? 22 : 18} fill={color} stroke="#07121a" strokeWidth="5" />
              {p.hasBomb && <rect x="-8" y="-8" width="16" height="16" fill="#a93226" />}
              {label && (
                <text
                  x={label.x}
                  y={label.y + 11}
                  textAnchor="middle"
                  fill={pov ? '#72ffe2' : 'white'}
                  fontSize={pov ? 38 : 30}
                  fontWeight="600"
                  stroke="#08121b"
                  strokeWidth="8"
                  paintOrder="stroke"
                >
                  {label.caption}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="legend">
        <span>{l('ct')}</span>
        <span>{l('t')}</span>
      </div>
      {(!path || broken) && <small>{l('noMap')}</small>}
      {!sorted.length && (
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
      {latest && <strong className="event-flash">{labelEvent(latest, l)}</strong>}
    </div>
  );
}
