import { fireCells, type utilityAt } from './replay-actions';
import { clamp, heat, noise, size, smooth, turbulence, type EffectTexture } from './radar-texture';

type Fire = ReturnType<typeof utilityAt>['fires'][number];

// Use the sampled contour as the source of one continuous heat field. The
// motion is anchored in map coordinates so a hull update cannot reshuffle it.
export function shadeFire({ density, pixels }: EffectTexture, fire: Fire) {
  const cells = fireCells(fire.points);
  if (cells.length === 0) cells.push(fire.center);
  const xs = cells.map((p) => p.x),
    ys = cells.map((p) => p.y);
  const left = Math.min(...xs) - 83;
  const top = Math.max(...ys) + 117;
  const extent = Math.max(Math.max(...xs) - left + 83, top - Math.min(...ys) + 70);
  const scale = size / extent;
  const time = fire.age;

  density.fill(0);
  for (const p of cells) {
    const seed = p.x * 13 + p.y * 29;
    const cx = (p.x - left + (noise(seed) - 0.5) * 24) * scale;
    const cy = (top - p.y + (noise(seed + 1) - 0.5) * 19) * scale;
    const pulse = Math.sin(time * (6 + 5 * noise(seed + 2)) + seed);
    const radius = (35 + noise(seed + 3) * 17 + pulse * 6) * scale;
    for (let y = Math.max(0, Math.floor(cy - radius * 1.9)); y <= Math.min(size - 1, cy + radius); y++) {
      const v = ((y - cy) / radius) * (y < cy ? 0.54 : 1);
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(size - 1, cx + radius); x++) {
        const u = (x - cx) / radius;
        const d = 1 - u * u - v * v;
        if (d > 0) density[y * size + x] += d * d * (0.86 + pulse * 0.18);
      }
    }
  }

  for (let y = 0; y < size; y++) {
    const v = y / scale - top;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const u = x / scale + left;
      const flow = turbulence(u * 0.35, v * 0.24 + time * 77);
      const curl = turbulence(u * 0.84 + 8 * flow, v * 0.38 + time * 113);
      const sx = Math.round(x + scale * (flow * 22 + curl * 14));
      const sy = Math.round(y + scale * (curl * 29 + 5));
      const source = sx < 0 || sx >= size ? 0 : (density[sy * size + sx] ?? 0);
      const detail = turbulence(u * 1.43 - 13 * curl, v * 1.05 + time * 173);
      const value = (1 - 1 / (1 + source)) * 1.05 + flow * 0.57 + curl * 0.51 + detail * 0.36;
      const opacity = smooth(source * 2.97) * (0.33 + 0.67 * smooth(value * 2.3));
      heat(pixels, i * 4, clamp(value), opacity);
    }
  }
  return { x: left, y: top, extent, cells };
}
