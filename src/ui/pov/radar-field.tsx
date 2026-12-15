import React from 'react';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { PlayerPosition } from 'csdm/common/types/player-position';
import type { ReplayEvent } from 'csdm/common/pov';
import { EliminationIcon, ObjectiveIcon, GameGlyph } from './replay-glyphs';
import type { CombatFrame } from './radar-combat';
import { HealthToken, Traces } from './radar-vitals';
import { RadarUtility, UtilityTargets } from './radar-utility';
import { radarSize, utilityAt, type ActionIndex, type Projection } from './replay-actions';
import {
  activeObjective,
  eventAction,
  isWorldEvent,
  objectiveDuration,
  playerLayers,
  placeDefuseIcon,
  placeNames,
} from './replay-model';
import { usePovLabel } from './use-pov-label';

type Props = {
  mapName: string;
  positions: PlayerPosition[];
  roster: { id: string; number: number; blind: number; state: { health: number } }[];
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
      <linearGradient id="cone-view">
        <stop stopColor="#fff" stopOpacity=".62" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
      <radialGradient id="view-light">
        <stop stopColor="#fff" stopOpacity=".56" />
        <stop offset=".48" stopColor="#e3edff" stopOpacity=".22" />
        <stop offset="1" stopColor="#d1e5ff" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="shot-light">
        <stop stopColor="#fff9c4" />
        <stop offset=".4" stopColor="#ffbc55" stopOpacity=".85" />
        <stop offset="1" stopColor="#ff8844" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

function Facing({
  side,
  selected,
  r,
  pulse,
  blind,
}: {
  side: TeamNumber;
  selected: boolean;
  r: number;
  pulse?: number;
  blind: number;
}) {
  const blue = side === TeamNumber.CT;
  const color = blue ? ct : t;
  const length = r * (selected ? 7.5 : 4.75);
  const tip = r + (selected ? 6 : 4);
  return (
    <g data-facing="">
      <g transform={'scale(' + length + ')'} opacity={(selected ? 1 : 0.64) * (1 - 0.92 * blind)}>
        <path d="M0 0 .89-.465Q1.115 0 .89.465Z" fill={blue ? 'url(#cone-ct)' : 'url(#cone-t)'} />
        {selected && <path d="M0 0 .85-.19 1 0 .85.19Z" fill="url(#cone-view)" />}
      </g>
      <path
        d={'M' + r + ' -3.1L' + tip + ' 0 ' + r + ' 3.1Q' + (r + 1.2) + ' 0 ' + r + ' -3.1Z'}
        fill={selected ? '#fff' : color}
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
  size,
  hit,
  age,
  project,
  unit,
  player,
}: {
  event: ReplayEvent;
  size: number;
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
      <g transform={'scale(' + unit + ') translate(' + -size / 2 + ' ' + -size / 2 + ')'}>
        <EliminationIcon death={true} size={size} />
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
  const players = playerLayers(positions, player, hovered);
  const badges = players.map((p) => ({
    ...project.point(p),
    member: roster.find((row) => row.id === p.playerSteamId),
    selected: p.playerSteamId === player,
    name: showNames || p.playerSteamId === hovered ? p.playerName : '',
  }));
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
  for (const [i, p] of players.entries()) {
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
            aria-label={eventAction(activeSite, l)}
            data-tip={eventAction(activeSite, l)}
            color={defused ? ct : activeSite.kind === 'explode' ? '#ffa261' : '#ffdb88'}
            transform={'translate(' + icon.x + ' ' + icon.y + ') scale(' + unit + ')'}
          >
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
            size={2 * r + 2}
            hit={combat.fatal.has(e)}
            age={(tick - e.tick) / index.rate}
            project={project}
            unit={unit}
            player={player}
          />
        ))}
        {players.map((p, i) => {
          const { x, y, selected } = badges[i];
          return (
            <g key={p.playerSteamId} opacity={level(p.z)} transform={'translate(' + x + ' ' + y + ')'}>
              <g transform={'rotate(' + -p.yaw + ') scale(' + unit + ')'}>
                <Facing
                  side={p.side}
                  r={r}
                  selected={selected}
                  blind={badges[i].member?.blind ?? 0}
                  pulse={pulses.get(p.playerSteamId)}
                />
              </g>
            </g>
          );
        })}
        {players.map((p, i) => {
          const { x, y, selected } = badges[i];
          const highlight = p.playerSteamId === hovered;
          const { member } = badges[i];
          const blind = member?.blind ?? 0;
          const number = member?.number;
          const color = p.side === TeamNumber.CT ? ct : t;
          const pulse = pulses.get(p.playerSteamId);
          const active = selected || highlight;
          return (
            <g
              key={p.playerSteamId}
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
                (pulse !== undefined ? ' · ' + l('shooting') : '') +
                (blind > 0 ? ' · ' + l('blinded') : '')
              }
            >
              {active && <circle r={r * 2.3} fill="url(#view-light)" pointerEvents="none" />}
              <HealthToken
                color={active ? (p.side === TeamNumber.CT ? '#b4e8ff' : '#ffe2a1') : color}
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
              {blind > 0 && (
                <g
                  data-blind=""
                  data-tip={l('blinded')}
                  transform={'translate(' + (-r - 8) + ' ' + (-r - 8) + ')'}
                  color="#fffdf4"
                  opacity={blind}
                >
                  <circle cx="6" cy="6" r="6.6" fill={ink} />
                  <GameGlyph name="blind" size={12} />
                </g>
              )}
            </g>
          );
        })}
        {players.map((p, i) => {
          const { x, y, selected } = badges[i];
          const name = names.get(i);
          if (!name) return null;
          const color = p.side === TeamNumber.CT ? ct : t;
          const height = fontSize * 1.42;
          return (
            <g
              key={p.playerSteamId}
              data-name-plate=""
              transform={'translate(' + x + ' ' + y + ')'}
              opacity={level(p.z)}
            >
              {Math.hypot(name.x, name.y) > radius + fontSize * 1.4 && (
                <line x2={name.x} y2={name.y} stroke={color} strokeWidth={unit * 0.85} opacity=".75" />
              )}
              <rect
                x={name.x - name.half}
                y={name.y - height / 2}
                width={name.half * 2}
                height={height}
                rx={unit * 4.5}
                fill="var(--pov-popup)"
              />
              <text
                x={name.x}
                y={name.y + fontSize * 0.34}
                fill={color}
                fontSize={fontSize * (selected ? 1.04 : 1)}
                fontWeight={selected ? 600 : 510}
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
