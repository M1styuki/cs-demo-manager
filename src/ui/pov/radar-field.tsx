import React from 'react';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { PlayerPosition } from 'csdm/common/types/player-position';
import type { ReplayEvent } from 'csdm/common/pov';
import { EliminationIcon, ObjectiveIcon, GameGlyph } from './replay-glyphs';
import type { CombatFrame } from './radar-combat';
import { HealthToken, Traces, Impact } from './radar-vitals';
import { RadarUtility, UtilityTargets } from './radar-utility';
import { radarSize, utilityAt, type ActionIndex, type Projection } from './replay-actions';
import {
  activeObjective,
  eventAction,
  isWorldEvent,
  objectiveDuration,
  placeBadges,
  placeDefuseIcon,
  placeNames,
} from './replay-model';
import { usePovLabel } from './use-pov-label';

type Props = {
  mapName: string;
  positions: PlayerPosition[];
  roster: { id: string; number: number; state: { health: number } }[];
  project: Projection;
  level: (z: number) => number;
  width: number;
  index: ActionIndex;
  pulses: Map<string, number>;
  combat: CombatFrame;
  events: ReplayEvent[];
  tick: number;
  player: string;
  hovered: string;
  showNames: boolean;
  hover: (player: string) => void;
};
const ink = '#0c1220';
const ct = '#80d1ff';
const t = '#ffd17e';

function RadarDefs() {
  return (
    <defs>
      <filter id="studio-radar" colorInterpolationFilters="sRGB" x="-2%" y="-2%" width="104%" height="104%">
        <feColorMatrix
          type="matrix"
          values=".72 .31 .10 0 .001
                                               .18 .83 .19 0 .015
                                               .14 .44 .73 0 .035
                                               0   0   0   1 0"
        />
      </filter>
      {([ct, t] as const).map((color, i) => (
        <linearGradient key={color} id={i ? 'cone-t' : 'cone-ct'}>
          <stop offset="0" stopColor={color} stopOpacity=".52" />
          <stop offset=".6" stopColor={color} stopOpacity=".17" />
          <stop offset="1" stopColor={color} stopOpacity=".01" />
        </linearGradient>
      ))}
      <radialGradient id="shot-light">
        <stop stopColor="#fff9c4" />
        <stop offset=".4" stopColor="#ffbc55" stopOpacity=".85" />
        <stop offset="1" stopColor="#ff8844" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

function Facing({ side, selected, r, pulse }: { side: TeamNumber; selected: boolean; r: number; pulse?: number }) {
  const blue = side === TeamNumber.CT;
  const color = blue ? ct : t;
  const length = r * (selected ? 5.5 : 4.25);
  const tip = r + 5;
  return (
    <g data-facing="">
      <g transform={'scale(' + length + ')'} opacity={selected ? 1 : 0.77}>
        <path d="M0 0 .89-.465Q1.115 0 .89.465Z" fill={blue ? 'url(#cone-ct)' : 'url(#cone-t)'} />
        <path d="M.89-.465 0 0 .89.465" stroke={color} opacity=".35" strokeWidth=".017" fill="none" />
      </g>
      <path
        d={'M' + (r - 1) + ' -3.45L' + tip + ' 0 ' + (r - 1) + ' 3.45Z'}
        fill={selected ? '#fbfdff' : color}
        stroke={ink}
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      {pulse !== undefined && (
        <g data-shot="" transform={'translate(' + tip + ' 0)'} opacity={1 - pulse * pulse}>
          <circle cx="3.5" r={10 - 3 * pulse} fill="url(#shot-light)" />
          <path d={'M0-1.45L' + (14 + pulse * 14) + ' 0 0 1.45Z'} fill="#fff5bb" />
          <path d="M1 0 9-4 5 0 9 4Z" fill="#fffde2" />
          <circle cx="2" r="2.6" fill="#fff" />
          <path d="M-2-6 1-8M-2 6 1 8" stroke="#ffe6a6" strokeWidth="1" strokeLinecap="round" />
        </g>
      )}
    </g>
  );
}

function Elimination({
  event: e,
  hit,
  age,
  project,
  unit,
  player,
}: {
  event: ReplayEvent;
  hit: boolean;
  age: number;
  project: Projection;
  unit: number;
  player: string;
}) {
  const { x, y } = project.point(e);
  const enemy = e.victim === player;
  const color = enemy ? '#ff998a' : e.player === player ? '#76ffdd' : '#f6ebde';
  const displacement =
    e.fromX !== undefined && e.fromY !== undefined && !isWorldEvent(e) && e.player !== e.victim
      ? { dx: project.x(e.fromX) - x, dy: project.y(e.fromY) - y }
      : undefined;
  const strength = Math.min(1, (2.6 - age) / 0.85);
  const radius = enemy || e.player === player ? 9 : 7.5;
  const pop = Math.min(1, age / 0.45);
  return (
    <g data-elimination="" transform={'translate(' + x + ' ' + y + ')'} opacity={strength}>
      {displacement && !hit && age < 0.58 && (
        <g
          transform={'rotate(' + (Math.atan2(displacement.dy, displacement.dx) * 180) / Math.PI + ')'}
          opacity={(1 - age / 0.58) * 0.88}
        >
          <path
            d={'M0 0 H' + Math.hypot(displacement.dx, displacement.dy)}
            stroke={ink}
            strokeWidth={unit * 2.8}
            opacity=".5"
          />
          <path d={'M0 0 H' + Math.hypot(displacement.dx, displacement.dy)} stroke={color} strokeWidth={unit * 1.2} />
        </g>
      )}
      <g transform={'scale(' + unit + ')'} color={color}>
        {age < 0.45 && (
          <circle
            r={radius + 4 + pop * 11}
            opacity={1 - pop}
            stroke={color}
            strokeWidth="1.5"
            fill={color}
            fillOpacity=".12"
          />
        )}
        {hit && <Impact r={radius} age={age} />}
        <circle r={radius} fill={ink} stroke={color} strokeWidth="1.1" opacity=".92" />
        <g transform={'translate(' + -radius * 0.75 + ' ' + -radius * 0.75 + ')'}>
          {e.headshot ? (
            <GameGlyph name="elimination-headshot" size={radius * 1.5} />
          ) : (
            <EliminationIcon size={radius * 1.5} />
          )}
        </g>
      </g>
    </g>
  );
}
export function RadarField({
  mapName,
  positions,
  roster,
  project,
  level,
  width,
  index,
  pulses,
  combat,
  events,
  tick,
  player,
  hovered,
  showNames,
  hover,
}: Props) {
  const l = usePovLabel();
  const { unit, radius, fontSize } = radarSize(width);
  const r = radius / unit;
  const places = positions.map((p) => ({
    ...project.point(p),
    selected: p.playerSteamId === player,
    name: showNames || p.playerSteamId === hovered ? p.playerName : '',
  }));
  const badges = placeBadges(places, radius);
  const recent = events.filter((e) => e.kind === 'kill' && e.tick <= tick && tick - e.tick < index.rate * 2.6);
  const utility = utilityAt(index, tick);
  const activeSite = activeObjective(events, tick, index.rate);
  const site = activeSite && project.point(activeSite);
  const defused = activeSite?.kind === 'defuse';
  const icon = defused && site ? placeDefuseIcon(site, badges, radius, unit) : site;
  const blocked = [
    ...utility.flights.map((f) => project.point(f.head)),
    ...utility.effects.map(project.point),
    ...utility.fires.map((f) => project.point(f.center)),
    ...recent.map(project.point),
    ...(icon ? [icon] : []),
  ];
  for (const [i, p] of positions.entries()) {
    if (!badges[i].name) continue;
    const angle = (-p.yaw * Math.PI) / 180;
    for (const d of pulses.has(p.playerSteamId) ? [7, 18, 27] : [5]) {
      const reach = radius + d * unit;
      blocked.push({ x: badges[i].x + Math.cos(angle) * reach, y: badges[i].y + Math.sin(angle) * reach });
    }
  }
  const names = placeNames(badges, radius, fontSize, blocked);
  return (
    <>
      {(utility.effects.length > 0 || utility.flights.length > 0 || utility.fires.length > 0) && (
        <RadarUtility utility={utility} project={project} unit={unit} level={level} />
      )}
      <svg viewBox="0 0 1000 1000" role="img" aria-label={mapName}>
        <RadarDefs />
        <Traces lines={combat.lines} project={project} level={level} unit={unit} />
        <UtilityTargets utility={utility} project={project} unit={unit} level={level} />
        {activeSite && site && icon && (
          <g
            data-objective={activeSite.kind}
            color={defused ? ct : activeSite.kind === 'explode' ? '#ffa261' : '#ffdb88'}
            transform={'translate(' + icon.x + ' ' + icon.y + ') scale(' + unit + ')'}
          >
            <title>{eventAction(activeSite, l)}</title>
            {icon !== site && (
              <line x2={(site.x - icon.x) / unit} y2={(site.y - icon.y) / unit} stroke="currentColor" opacity=".8" />
            )}
            {activeSite.kind === 'explode' && (
              <circle
                r={12 + ((tick - activeSite.tick) / index.rate) * 25}
                fill="url(#shot-light)"
                opacity={1 - (tick - activeSite.tick) / (index.rate * objectiveDuration)}
              />
            )}
            <circle r="9.7" fill={defused ? ink : '#261d19'} opacity=".9" />
            <g transform="translate(-8 -8)">
              <ObjectiveIcon size={16} kind={activeSite.kind} />
            </g>
          </g>
        )}
        {recent.map((e, i) => (
          <Elimination
            key={e.tick + '-' + i}
            event={e}
            hit={combat.fatal.has(e)}
            age={(tick - e.tick) / index.rate}
            project={project}
            unit={unit}
            player={player}
          />
        ))}
        {positions.map((p, i) => {
          const { x, y, selected } = badges[i];
          const dx = places[i].x - x;
          const dy = places[i].y - y;
          const color = p.side === TeamNumber.CT ? ct : t;
          return (
            <g key={i} opacity={level(p.z)} transform={'translate(' + x + ' ' + y + ')'}>
              {Math.hypot(dx, dy) > radius && (
                <>
                  <line x2={dx} y2={dy} stroke={color} strokeWidth={unit} opacity=".88" />
                  <circle cx={dx} cy={dy} r={unit * 2} fill={color} stroke={ink} strokeWidth={unit * 0.7} />
                </>
              )}
              <g transform={'rotate(' + -p.yaw + ') scale(' + unit + ')'}>
                <Facing side={p.side} r={r} selected={selected} pulse={pulses.get(p.playerSteamId)} />
              </g>
            </g>
          );
        })}
        {positions.map((p, i) => {
          const { x, y, selected } = badges[i];
          const highlight = p.playerSteamId === hovered;
          const member = roster.find((row) => row.id === p.playerSteamId);
          const number = member?.number;
          const color = p.side === TeamNumber.CT ? ct : t;
          const pulse = pulses.get(p.playerSteamId);
          const lastKill = recent.findLast((e) => e.player === p.playerSteamId && e.player !== e.victim);
          const killTime = lastKill ? (tick - lastKill.tick) / index.rate : Infinity;
          const active = selected || highlight;
          return (
            <g
              key={i}
              data-pawn=""
              data-selected={selected}
              transform={'translate(' + x + ' ' + y + ') scale(' + unit + ')'}
              opacity={level(p.z)}
              onPointerEnter={() => hover(p.playerSteamId)}
              onPointerLeave={() => hover('')}
              aria-label={
                p.playerName +
                ' · ' +
                l('health') +
                ' ' +
                (member?.state.health ?? p.health) +
                (pulse !== undefined ? ' · ' + l('shooting') : '')
              }
            >
              {killTime < 0.72 && (
                <circle
                  r={r + 5 + 10 * killTime}
                  fill="none"
                  stroke="#81ffdc"
                  strokeWidth="1.35"
                  opacity={1 - killTime / 0.72}
                />
              )}
              {active && (
                <>
                  <circle r={r + 2.5} fill="none" stroke={ink} strokeWidth="2.9" />
                  <circle r={r + 2.5} fill="none" stroke={highlight ? 'white' : '#e9e7ff'} strokeWidth="1.4" />
                </>
              )}
              <HealthToken
                color={color}
                r={r}
                health={member?.state.health ?? p.health}
                number={number}
                loss={combat.loss.get(p.playerSteamId)}
              />
              {p.hasBomb && (
                <g transform={'translate(' + r * 0.48 + ' ' + r * 0.44 + ')'} color="#ffcf73">
                  <circle cx="5" cy="5" r="6" fill={ink} />
                  <GameGlyph name="bomb" size={10} />
                </g>
              )}
              {p.flashDurationRemaining > 0 && (
                <g transform={'translate(' + (-r - 6) + ' ' + (-r - 6) + ')'} color="#fff9c9">
                  <circle cx="5.5" cy="5.5" r="6.1" fill={ink} />
                  <GameGlyph name="blind" size={11} />
                </g>
              )}
            </g>
          );
        })}
        {positions.map((p, i) => {
          const { x, y, selected } = badges[i];
          const name = names.get(i);
          if (!name) return null;
          const color = p.side === TeamNumber.CT ? ct : t;
          const height = fontSize * 1.42;
          return (
            <g key={i} data-name-plate="" transform={'translate(' + x + ' ' + y + ')'} opacity={level(p.z)}>
              {Math.hypot(name.x, name.y) > radius + fontSize * 1.4 && (
                <line x2={name.x} y2={name.y} stroke={color} strokeWidth={unit * 0.85} opacity=".75" />
              )}
              <rect
                x={name.x - name.half}
                y={name.y - height / 2}
                width={name.half * 2}
                height={height}
                rx={unit * 3.4}
                fill="#0b101d"
                fillOpacity=".90"
                stroke={color}
                strokeOpacity={selected ? 0.4 : 0.18}
                strokeWidth={unit * 0.7}
              />
              <text
                x={name.x}
                y={name.y + fontSize * 0.34}
                fill={color}
                fontSize={fontSize * (selected ? 1.04 : 1)}
                fontWeight={selected ? 700 : 580}
                textAnchor="middle"
              >
                {name.caption}
              </text>
            </g>
          );
        })}
      </svg>
    </>
  );
}
