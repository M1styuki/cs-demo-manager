import { fireCells, isTurn, type utilityAt, type Projection } from './replay-actions';
import { cloudStamp, noise } from './radar-cloud';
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

function cloud(ctx: Context, e: Burst, px: number) {
  const age = e.age;
  const alpha = ctx.globalAlpha * Math.min(1, e.remaining / 1.45);
  const growth = 1 - Math.exp(-4.9 * age) * 0.75;
  const r = Math.max(12.5, 140 * px) * growth;
  const phase = noise(e.tick) * tau;
  ctx.globalAlpha = alpha;
  glow(ctx, 0, 2, r * 1.42, '#182235dc', '#243143bb', '#21304700');
  // A slower layer of drifting haze behind the rising, brighter banks.
  for (let i = 0; i < 12; i++) {
    const n = i * 5 + e.tick;
    const a = phase + i * 2.4 + 0.14 * Math.sin(age * 0.5 + i) + age * 0.066;
    const offset = i < 8 ? 0.66 : 0.27;
    const x = Math.cos(a) * r * offset;
    const y = Math.sin(a) * r * offset - 0.06 * r * Math.sin(age + n);
    const scale = r * (0.49 + 0.2 * noise(n) + 0.09 * Math.sin(age * 1.23 + n));
    ctx.globalAlpha = alpha * (i < 8 ? 0.73 : 0.9);
    ctx.drawImage(cloudStamp(i), x - scale, y - scale, 2 * scale, 2 * scale);
  }
  ctx.globalAlpha = alpha * 0.35;
  glow(ctx, -r * 0.3, -r * 0.36, r * 0.94, '#f0f9ff', '#d6ecff75', '#d6ecff00');
}

function flame(ctx: Context, x: number, y: number, r: number, phase: number) {
  const height = r * (2.05 + 1.83 * Math.sin(phase * Math.PI));
  const sway = Math.sin(phase * tau) * r * 0.84;
  const gradient = ctx.createLinearGradient(x, y + r * 0.3, x, y - height);
  gradient.addColorStop(0, '#fff8bf');
  gradient.addColorStop(0.34, '#ffca51');
  gradient.addColorStop(0.7, '#ff6a1ef5');
  gradient.addColorStop(1, '#ff682015');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(x - r, y);
  ctx.bezierCurveTo(x - r * 1.07, y - r, x + sway + r * 0.15, y - r, x - sway, y - height);
  ctx.bezierCurveTo(x + sway + r, y - r, x + r * 1.3, y - r, x + r, y);
  ctx.quadraticCurveTo(x, y + r * 0.62, x - r, y);
  ctx.fill();
  glow(ctx, x, y - r * 0.5, r * 1.64, '#ffef927a', '#ffb5324d', '#ffbf1b00');
}

function inferno(ctx: Context, fire: Frame['fires'][number], point: (p: Point) => Point, px: number) {
  const center = point(fire.center);
  const cells = fireCells(fire.points).map(point);
  if (!cells.length) cells.push(center);
  const r = Math.max(2.45, 35 * px);
  const phase = fire.age;
  const base = ctx.globalAlpha * Math.min(1, 0.36 + fire.age * 5, 0.16 + fire.remaining * 4);
  ctx.globalAlpha = base;
  // The footprint comes from this tick's polygon, not a fixed-radius sprite.
  for (const p of cells) {
    glow(ctx, p.x, p.y, r * 2.1, '#ff751ac3', '#ff471855', '#ed340000');
  }
  for (let i = 0; i < cells.length; i++) {
    const p = cells[i];
    const a = noise(i * 4);
    const f = (phase * (1.5 + a * 1.12) + noise(i)) % 1;
    ctx.globalAlpha = base * (0.66 + Math.sin(f * Math.PI) * 0.32);
    flame(ctx, p.x + r * (noise(i * 19) - 0.5) * 0.47, p.y + r * (a - 0.5) * 0.65, r * (0.4 + a * 0.53), f);
    if (i % 2 === 0) {
      const life = (f + 0.35) % 1;
      ctx.globalAlpha = base * (1 - life);
      const x = p.x + r * Math.sin(life * 2 + i) * life;
      const y = p.y - r * (1.2 + life * 3.35);
      stroke(ctx, { x, y }, { x: x + 0.4, y: y - r * 0.42 }, '#ffee9c', 0.93);
    }
  }
}

function flash(ctx: Context, e: Burst, r: number) {
  const t = e.age / (e.age + e.remaining);
  const alpha = ctx.globalAlpha;
  const factor = Math.sqrt(1 - t);
  ctx.globalAlpha = alpha * (1 - t);
  ripple(ctx, (0.48 + Math.sqrt(t) * 1.24) * r, '#fff9ccad', 1.3 - t);
  glow(ctx, 0, 0, 2 * r * factor, '#fffff9', '#ffe6a966', '#ffd98400');
  ctx.rotate(0.13 + noise(e.tick) * 0.38);
  for (let i = 0; i < 12; i++) {
    ctx.rotate(tau / 12);
    const main = i % 3 === 0;
    const length = r * (main ? 1.96 : 0.78 + noise(i)) * (0.75 + factor * 0.25);
    const width = main ? 2.2 : 1.05;
    const light = ctx.createLinearGradient(0, 0, length, 0);
    light.addColorStop(0, '#fffffa');
    light.addColorStop(0.47, main ? '#fffadcda' : '#fff7bf93');
    light.addColorStop(1, '#fff4af00');
    ctx.beginPath();
    ctx.moveTo(0, -width);
    ctx.lineTo(length, 0);
    ctx.lineTo(0, width);
    ctx.fillStyle = light;
    ctx.fill();
  }
  ctx.globalAlpha = alpha * Math.min(1, e.remaining * 5);
  glow(ctx, 0, 0, r * 0.68 * factor, '#ffffff', '#fffdeade', '#fffbd600');
}

function blast(ctx: Context, e: Burst, r: number) {
  const t = e.age / (e.age + e.remaining);
  const alpha = ctx.globalAlpha;
  const expand = Math.sqrt(t);
  ctx.globalAlpha = alpha * (1 - t);
  ripple(ctx, (0.3 + expand * 1.21) * r, '#ffd4a29c', 1.45 - t);
  const cloudSize = r * (0.44 + expand * 0.82);
  ctx.globalAlpha = alpha * (1 - t) * 0.62;
  ctx.drawImage(cloudStamp(e.tick), -cloudSize, -cloudSize, 2 * cloudSize, 2 * cloudSize);
  ctx.globalAlpha = alpha * (1 - t);
  glow(ctx, 0, 0, r * 1.29, '#ffffb4', '#ff701ba8', '#ff3b0700');
  glow(ctx, 0, 0, r * 0.77, '#fffce8', '#ffdd5acd', '#ff461100');
  for (let i = 0; i < 29; i++) {
    const a = tau * noise(i + e.tick);
    const near = (0.14 + expand) * r * (0.5 + noise(i + 40));
    const far = near + (1 - t) * (0.08 + noise(i + 78) * 0.49) * r;
    const x = Math.cos(a),
      y = Math.sin(a);
    ctx.globalAlpha = alpha * (1 - t) * (0.5 + noise(i) * 0.5);
    stroke(
      ctx,
      { x: x * near, y: y * near },
      { x: x * far, y: y * far },
      i % 3 === 0 ? '#ffae55' : '#fff3b2',
      0.8 + noise(i) * 0.8,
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
