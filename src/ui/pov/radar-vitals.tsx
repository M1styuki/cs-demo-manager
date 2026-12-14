import React, { useId } from 'react';
import type { CombatFrame, Loss } from './radar-combat';
import type { Projection } from './replay-actions';
import { healthLevel } from './player-kit';

const ink = '#0b1321';

export function Traces({
  lines,
  project,
  unit,
  level,
}: {
  lines: CombatFrame['lines'];
  project: Projection;
  unit: number;
  level: (z: number) => number;
}) {
  return (
    <g pointerEvents="none">
      <defs>
        <linearGradient id="shot-trail">
          <stop stopColor="#fffde2" />
          <stop offset=".28" stopColor="#ffda86" stopOpacity=".92" />
          <stop offset="1" stopColor="#ffb45b" stopOpacity="0" />
        </linearGradient>
      </defs>
      {lines.map(({ trace, age }, i) => {
        const from = project.point(trace.origin);
        const to = trace.end && project.point(trace.end);
        const angle = to ? (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI : -trace.origin.yaw;
        const distance = to ? Math.hypot(to.x - from.x, to.y - from.y) / unit : Math.min(204, 305 / unit);
        const glow = to ? '#ff8055' : '#ffb156';
        const width = to ? 1.55 : 1.1;
        return (
          <g
            key={i}
            data-trace={trace.hit ? 'hit' : 'open'}
            opacity={(1 - age * age) * level(trace.origin.z)}
            transform={'translate(' + from.x + ' ' + from.y + ') rotate(' + angle + ') scale(' + unit + ')'}
          >
            <rect
              width={distance}
              y={-2.4}
              height={4.8}
              fill={to ? glow : 'url(#shot-trail)'}
              opacity={to ? 0.25 : 0.16}
            />
            <rect width={distance} y={-width / 2} height={width} fill={to ? '#fff7db' : 'url(#shot-trail)'} />
            {to && <circle cx={distance} r={Math.max(1.5, 6 * (1 - age))} fill="#ffb375" opacity=".95" />}
          </g>
        );
      })}
    </g>
  );
}

// Relative to demo time, including when playback is paused or reversed.
export function Impact({ r, age }: { r: number; age: number }) {
  if (age >= 0.35) return null;
  const t = age / 0.35;
  const d = r + 2 + t * 4;
  return (
    <g data-impact="" opacity={1 - t * t} pointerEvents="none">
      <circle r={r + 1.2} fill="none" stroke="#ff8572" strokeWidth="2.25" />
      {[45, 135, 225, 315].map((angle) => (
        <g key={angle} transform={'rotate(' + angle + ')'}>
          <path d={'M' + d + ' 0h' + (6.5 - 2 * t)} stroke={ink} strokeWidth="3.5" strokeLinecap="round" />
          <path d={'M' + d + ' 0h' + (6.5 - 2 * t)} stroke="#ff9581" strokeWidth="2.15" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

export function HealthToken({
  r,
  color,
  number,
  health,
  loss,
}: {
  r: number;
  color: string;
  number?: number;
  health: number;
  loss?: Loss;
}) {
  const id = useId();
  const level = healthLevel(health);
  const prior = loss ? Math.min(level, healthLevel(loss.before)) : level;
  const flash = loss ? Math.max(0, 1 - loss.age / 0.52) : 0;
  const light = health <= 76;
  return (
    <>
      {level > 0 && (
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset={prior} stopColor={ink} />
            <stop offset={prior} stopColor="#ff927e" stopOpacity={flash} />
            <stop offset={level} stopColor="#ff927e" stopOpacity={flash} />
            <stop offset={level} stopColor={color} />
          </linearGradient>
        </defs>
      )}
      {level > 0 && <circle r={r} fill={ink} />}
      <circle
        data-token=""
        data-health={health}
        r={r}
        fill={level === 0 ? color : 'url(#' + id + ')'}
        stroke={ink}
        strokeWidth="1.55"
      />
      <circle r={r - 0.94} fill="none" stroke={color} opacity=".94" strokeWidth={health < 100 ? 1.23 : 0.65} />
      {loss && <Impact r={r} age={loss.age} />}
      <text
        textAnchor="middle"
        y={r * 0.45}
        fill={light ? '#fcfeff' : ink}
        stroke={light ? ink : 'none'}
        strokeWidth={light ? 1.65 : 0}
        paintOrder="stroke"
        strokeLinejoin="round"
        fontSize={r * (number && number >= 10 ? 1.02 : 1.27)}
        fontWeight="780"
      >
        {number}
      </text>
    </>
  );
}
