import { isTurn, type utilityAt, type Projection } from './replay-actions';
import { shadeCloud } from './radar-cloud';
import { shadeFire } from './radar-fire';
import { EffectTexture, noise, smooth } from './radar-texture';
import { utilityColor } from './replay-glyphs';

type Frame = ReturnType<typeof utilityAt>;
type Context = CanvasRenderingContext2D;
type Point = { x: number; y: number };
type Burst = Frame['effects'][number];

const tau = 2 * Math.PI;
function glow(ctx: Context, x: number, y: number, radius: number, hot: string, warm: string, edge: string) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, hot);
  gradient.addColorStop(0.48, warm);
  gradient.addColorStop(1, edge);
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}
function ripple(ctx: Context, r: number, color: string, width: number) {
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, tau);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}
function stroke(ctx: Context, a: Point, b: Point, color: string, width: number) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

// Reuse a single small scratch surface. Each draw consumes its pixels before
// the next effect is shaded, even when several events share the same tick.
const texture = new EffectTexture();

function plume(ctx: Context, e: Burst, kind: 'smoke' | 'mist' | 'dust', r: number, y: number) {
  const seed = e.tick + Math.round(e.x * 11 + e.y * 19);
  shadeCloud(texture, { seed, age: e.age, remaining: e.remaining, kind });
  texture.draw(ctx, -r, y - r, r * 2, r * 2);
}

function cloud(ctx: Context, e: Burst, px: number) {
  const expand = 1 - 0.84 * Math.exp(-4.85 * e.age);
  const r = Math.max(13, px * 145) * expand;
  const fade = smooth(e.remaining / 1.7);
  const alpha = ctx.globalAlpha * fade;
  ctx.globalAlpha = alpha * smooth(e.remaining / 2.85);
  glow(ctx, 0, r * 0.23, r * 1.42, '#10151ecc', '#151f3080', '#1b223000');
  ctx.globalAlpha = alpha;
  plume(ctx, e, 'smoke', r * 1.5, -r * 0.08);
}

function inferno(ctx: Context, fire: Frame['fires'][number], point: (p: Point) => Point, px: number) {
  const { x, y, extent, cells } = shadeFire(texture, fire);
  const corner = point({ x, y });
  const side = extent * px;
  const alpha = ctx.globalAlpha * Math.min(1, 0.24 + fire.age * 5, fire.remaining * 3);
  ctx.globalAlpha = alpha;
  const radius = Math.max(px * 67, 4.8);
  for (const p of cells) {
    const { x, y } = point(p);
    glow(ctx, x, y, radius, '#ff651933', '#fa471318', '#e6390d00');
  }
  texture.draw(ctx, corner.x, corner.y, side, side);

  for (const cell of cells) {
    const seed = cell.x * 13 + cell.y * 29;
    if (noise(seed) < 0.66) continue;
    const p = point(cell);
    const life = (fire.age * (1.15 + noise(seed + 1)) + noise(seed + 2)) % 1;
    const x = p.x + Math.sin(life * 4 + seed) * radius * life * 0.7;
    const y = p.y - radius * (0.35 + life * 2.1);
    ctx.globalAlpha = alpha * Math.sin(life * Math.PI);
    stroke(ctx, { x, y }, { x: x + 0.35, y: y - radius * 0.16 }, '#ffcf79', 0.8);
  }
}

function flash(ctx: Context, e: Burst, r: number) {
  const t = e.age / (e.age + e.remaining);
  const alpha = ctx.globalAlpha;
  const light = (1 - t) ** 2;
  // A short, local exposure, a softer afterimage and a thin suspended mist.
  // Keep the peak confined so it cannot wash out the nearby player markers.
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha = alpha * light;
  glow(ctx, 0, 0, 2.18 * r, '#edf9ffe3', '#bbdfff35', '#c2d5ff00');
  ctx.globalAlpha = alpha * (1 - t) * 0.78;
  plume(ctx, e, 'mist', r * (0.54 + 0.62 * Math.sqrt(t)), -t * r * 0.2);
  ctx.save();
  ctx.globalAlpha = alpha * light * 0.84;
  ctx.rotate((noise(e.tick) - 0.5) * 0.16);
  ctx.scale(1.68, 0.045 + light * 0.032);
  glow(ctx, 0, 0, r, '#ffffff', '#e2efff6b', '#d4e5ff00');
  ctx.restore();
  ctx.globalAlpha = alpha * smooth(1 - t);
  glow(ctx, 0, 0, r * (0.25 + light * 0.5), '#fffffc', '#fff3cf87', '#fff5d600');
  glow(ctx, 0, 0, r * (0.08 + light * 0.27), '#ffffff', '#ffffffdd', '#fffffb00');
}

function blast(ctx: Context, e: Burst, r: number) {
  const t = e.age / (e.age + e.remaining);
  const alpha = ctx.globalAlpha;
  const spread = 1 - Math.exp(-7 * t);
  const hot = 1 - smooth(t * 2.85);
  const size = r * (0.36 + spread * 1.05 + t * 0.23);
  ctx.globalAlpha = alpha * (1 - smooth(t));
  glow(ctx, 0, 1, size * 1.08, '#301a17a4', '#36201e45', '#35231d00');
  plume(ctx, e, 'dust', size, -t * r * 0.24);
  ctx.globalAlpha = alpha * hot;
  glow(ctx, 0, 0, r * (0.55 + hot * 0.42), '#fffde1', '#ffb9366e', '#ff530800');
  // Flecks decelerate and darken, with separate trajectories and lifetimes.
  for (let i = 0; i < 16; i++) {
    const seed = e.tick + i * 5;
    const life = t / (0.28 + noise(seed) * 0.68);
    if (life >= 1) continue;
    const a = tau * noise(seed + 1);
    const distance = r * (0.68 + 1.65 * noise(seed + 2));
    const velocity = (1 - life) ** 3;
    const x = Math.cos(a) * distance;
    const y = Math.sin(a) * distance;
    const fall = r * 0.72 * life * life;
    const tail = Math.min(1 - velocity, 0.11 * velocity * (0.45 + noise(seed + 3)));
    ctx.globalAlpha = alpha * (1 - life) * smooth(life * 7);
    stroke(
      ctx,
      { x: x * (1 - velocity), y: y * (1 - velocity) + fall },
      { x: x * (1 - velocity - tail), y: y * (1 - velocity - tail) + fall },
      i % 3 === 0 && life > 0.3 ? '#483934' : life < 0.38 ? '#ffe4ae' : '#dd8242',
      0.68 + noise(seed + 4) * 0.87,
    );
  }
}

function echo(ctx: Context, e: Burst, r: number) {
  const alpha = ctx.globalAlpha * Math.min(1, e.remaining * 2);
  for (let i = 0; i < 2; i++) {
    const t = (e.age * 1.5 + i * 0.5) % 1;
    ctx.globalAlpha = alpha * (1 - t);
    ripple(ctx, (0.28 + t) * r, utilityColor.decoy, 1.4);
  }
  ctx.globalAlpha = alpha;
  glow(ctx, 0, 0, 7, '#ffffff', '#ac89ffcf', '#9d78ff00');
}

function trail(ctx: Context, flight: Frame['flights'][number], point: (p: Point) => Point) {
  const alpha = ctx.globalAlpha;
  const path = flight.points.map(point);
  const color = utilityColor[flight.kind];
  if (path.length > 1) {
    ctx.beginPath();
    for (const p of path) ctx.lineTo(p.x, p.y);
    ctx.strokeStyle = '#0c102457';
    ctx.lineWidth = 3.1;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
  for (let i = 1; i < path.length; i++) {
    const f = i / (path.length - 1);
    const p = path[i],
      prev = path[i - 1];
    ctx.globalAlpha = alpha * f;

    stroke(ctx, prev, p, color, 0.65 + 1.48 * f);
    if (i > 1 && isTurn(path[i - 2], prev, p)) {
      glow(ctx, prev.x, prev.y, 4.4, '#fff', color + '9a', color + '00');
    }
  }
  ctx.globalAlpha = alpha;
  const end = point(flight.head);
  glow(ctx, end.x, end.y, 12, color, color + '65', color + '00');
}

export function paintUtility(
  ctx: Context,
  frame: Frame,
  project: Projection,
  unit: number,
  level: (z: number) => number,
) {
  const point = ({ x, y }: Point) => ({ x: project.x(x) / unit, y: project.y(y) / unit });
  const px = project.scale / unit;
  ctx.lineCap = 'round';
  for (const fire of frame.fires) {
    ctx.globalAlpha = level(fire.z);
    inferno(ctx, fire, point, px);
  }
  // Transient light and moving objects stay readable above persistent clouds.
  for (const e of frame.effects) {
    if (e.kind !== 'smoke') continue;
    const p = point(e);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = level(e.z);
    cloud(ctx, e, px);
    ctx.restore();
  }
  for (const e of frame.effects) {
    if (e.kind === 'smoke') continue;
    const p = point(e);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = level(e.z);
    const r = Math.min(32, Math.max(17, px * 176));
    if (e.kind === 'flash') flash(ctx, e, r);
    else if (e.kind === 'decoy') echo(ctx, e, r);
    else blast(ctx, e, r);
    ctx.restore();
  }
  for (const flight of frame.flights) {
    ctx.globalAlpha = level(flight.head.z);
    trail(ctx, flight, point);
  }
  ctx.globalAlpha = 1;
}
