import React, { useLayoutEffect, useRef } from 'react';
import { usePovLabel } from './use-pov-label';
import { utilityColor, UtilitySymbol } from './replay-glyphs';
import type { utilityAt, Projection } from './replay-actions';
import { paintUtility } from './radar-paint';

type Props = {
  utility: ReturnType<typeof utilityAt>;
  project: Projection;
  unit: number;
  level: (z: number) => number;
};

export function RadarUtility({ utility, project, unit, level }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const side = 1000 / unit;
  const pixels = Math.min(2048, Math.round(side * Math.max(1.75, window.devicePixelRatio)));
  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const ratio = pixels / side;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, side, side);
    paintUtility(ctx, utility, project, unit, level);
  }, [level, pixels, project, side, unit, utility]);
  return <canvas aria-hidden="true" data-utility-layer="" ref={canvas} width={pixels} height={pixels} />;
}

// Keep compact, sharp vector glyphs on moving objects. A stationary effect has
// its own silhouette; its transparent hit area still exposes a localised hint.
export function UtilityTargets({ utility, project, unit, level }: Props) {
  const l = usePovLabel();
  const place = (p: { x: number; y: number }) =>
    'matrix(' + [unit, 0, 0, unit, project.x(p.x), project.y(p.y)].join(' ') + ')';
  return (
    <>
      {utility.fires.map((fire, i) => (
        <circle
          key={i}
          data-effect="fire"
          transform={place(fire.center)}
          fill="transparent"
          r={10}
          data-tip={l('fire')}
          aria-label={l('fire')}
        />
      ))}
      {utility.effects.map((e) => (
        <circle
          key={[e.kind, e.id, e.tick].join('-')}
          transform={place(e)}
          data-effect={e.kind}
          data-tip={l(e.kind)}
          aria-label={l(e.kind)}
          fill="transparent"
          r={10}
        />
      ))}
      {utility.flights.map(({ id, head, kind }) => (
        <g
          key={kind + '-' + id}
          data-flight={kind}
          transform={place(head)}
          opacity={level(head.z)}
          data-tip={l(kind)}
          aria-label={l(kind)}
        >
          <circle r="7.35" fill="#0e121f" stroke={utilityColor[kind]} strokeWidth="1.1" />
          <UtilitySymbol kind={kind} />
        </g>
      ))}
    </>
  );
}
