import React from 'react';
import { usePovLabel } from './use-pov-label';
import { utilityColor, UtilitySymbol } from './replay-glyphs';
import type { utilityAt, Projection } from './replay-actions';

type Props = {
  utility: ReturnType<typeof utilityAt>;
  seconds: number;
  project: Projection;
  unit: number;
  level: (z: number) => number;
};

export function RadarUtility({ utility, seconds, project, unit, level }: Props) {
  const l = usePovLabel();
  const { flights, effects, fires } = utility;
  const place = (point: { x: number; y: number }) =>
    'matrix(' + [unit, 0, 0, unit, project.x(point.x), project.y(point.y)].join(' ') + ')';
  return (
    <g data-utility-layer="">
      <defs>
        <radialGradient id="replay-mist">
          <stop offset="0" stopColor="#c1d8f0" stopOpacity=".80" />
          <stop offset=".56" stopColor="#b2c8dd" stopOpacity=".73" />
          <stop offset=".84" stopColor="#a9bfd4" stopOpacity=".46" />
          <stop offset="1" stopColor="#a9bfd4" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="replay-flare">
          <stop offset="0" stopColor="#ffffee" stopOpacity=".95" />
          <stop offset=".32" stopColor="#fff6ce" stopOpacity=".52" />
          <stop offset="1" stopColor="#fff1a9" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="replay-fire" x1="0" y1="0" x2=".25" y2="1">
          <stop stopColor="#ffdc79" stopOpacity=".73" />
          <stop offset=".6" stopColor="#ff963b" stopOpacity=".66" />
          <stop offset="1" stopColor="#f45622" stopOpacity=".7" />
        </linearGradient>
      </defs>
      {fires.map((f, i) => {
        const points = f.points.map((v, n) => (n % 2 ? project.y(v) : project.x(v))).join(' ');
        const xs = f.points.filter((_, n) => n % 2 === 0);
        const ys = f.points.filter((_, n) => n % 2 === 1);
        return (
          <g key={i} data-effect="fire" opacity={level(f.z)}>
            <title>{l('fire')}</title>
            <polygon
              points={points}
              stroke="#e85730"
              strokeWidth={unit * 1.6}
              strokeLinejoin="round"
              fill="url(#replay-fire)"
            />
            <polygon points={points} stroke="#ffd078" strokeWidth={unit} strokeLinejoin="round" fill="none" />
            {xs.map((x, n) => (
              <circle
                key={n}
                cx={project.x(x)}
                cy={project.y(ys[n])}
                fill="#ffea90"
                r={unit * (1 + 0.4 * Math.sin(seconds * 6 + n))}
              />
            ))}
            <g transform={place(f.center)}>
              <circle r="6.5" fill="#481e0d" fillOpacity=".76" />
              <UtilitySymbol kind="fire" />
            </g>
          </g>
        );
      })}
      {effects.map((e) => {
        const smoke = e.kind === 'smoke';
        const decoy = e.kind === 'decoy';
        const progress = e.age / (e.age + e.remaining);
        const faded = Math.min(1, e.remaining / (smoke ? 1.15 : decoy ? 0.5 : 0.38));
        const size = smoke
          ? (0.28 + 0.72 * Math.min(1, e.age / 0.65)) * Math.max(10, (128 * project.scale) / unit)
          : decoy
            ? 11 + 6 * ((e.age * 1.6) % 1)
            : 9 + 20 * Math.sqrt(progress);
        return (
          <g
            data-effect={e.kind}
            key={[e.kind, e.id, e.tick].join('-')}
            opacity={level(e.z) * faded}
            transform={place(e)}
          >
            <title>{l(e.kind)}</title>
            {smoke ? (
              <>
                <circle r={size * 1.18} fill="url(#replay-mist)" />
                {Array.from({ length: 6 }, (_, i) => {
                  const angle = (i * Math.PI) / 3 + 0.04 * e.age;
                  return (
                    <circle
                      key={i}
                      cx={Math.cos(angle) * size * 0.51}
                      cy={Math.sin(angle) * size * 0.51}
                      r={size * (0.54 + 0.05 * Math.sin(e.age + i))}
                      fill="url(#replay-mist)"
                      opacity=".59"
                    />
                  );
                })}
                <circle r={size} fill="none" stroke="#d9e7f7" strokeDasharray="2 4" opacity=".45" strokeWidth=".85" />
              </>
            ) : (
              <>
                {e.kind === 'flash' && <circle r={size * 1.55} fill="url(#replay-flare)" opacity={1 - progress} />}
                <circle
                  r={size}
                  stroke={utilityColor[e.kind]}
                  strokeWidth={1.7 - progress}
                  fill={utilityColor[e.kind]}
                  fillOpacity={0.2 * (1 - progress)}
                  opacity={decoy ? 0.9 : 1 - progress}
                />
                {e.kind === 'frag' &&
                  Array.from({ length: 8 }, (_, i) => (
                    <path
                      key={i}
                      d={'M' + (size - 3) + ' 0h' + (3 + (i % 3))}
                      transform={'rotate(' + i * 45 + ')'}
                      stroke="#ffca78"
                      strokeWidth="1.7"
                      opacity={1 - progress}
                    />
                  ))}
              </>
            )}
            <circle r="7" fill="#151a25" fillOpacity=".86" />
            <UtilitySymbol kind={e.kind} />
          </g>
        );
      })}
      {flights.map(({ id, kind, points, head }) => {
        const color = utilityColor[kind];
        const path = points.map((p) => project.x(p.x) + ',' + project.y(p.y));
        const length = Math.max(1, Math.ceil((path.length - 1) / 5));
        return (
          <g key={kind + '-' + id} data-flight={kind} opacity={level(head.z)}>
            <title>{l(kind)}</title>
            <polyline
              points={path.join(' ')}
              strokeWidth={unit * 3}
              stroke="#091124"
              fill="none"
              opacity=".35"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {Array.from({ length: Math.ceil((path.length - 1) / length) }, (_, i) => {
              const t = Math.min(1, ((i + 1) * length) / (path.length - 1));
              return (
                <polyline
                  key={i}
                  points={path.slice(i * length, (i + 1) * length + 1).join(' ')}
                  strokeWidth={unit * (0.65 + t * 1.5)}
                  stroke={color}
                  opacity={0.25 + t * 0.75}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            })}
            <g transform={place(head)}>
              <circle r="7.6" fill="#111421" stroke={color} strokeWidth="1" />
              <UtilitySymbol kind={kind} />
            </g>
          </g>
        );
      })}
    </g>
  );
}
