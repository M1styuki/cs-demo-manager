// Small, shaded density maps generated once and layered at demo time. There
// is no animation clock or frame history, so reverse seeks are reproducible.
const stamps: OffscreenCanvas[] = [];
const size = 88;
const tau = Math.PI * 2;
export function noise(n: number) {
  const value = Math.sin(n * 75.371 + 13.129) * 43758.5453;
  return value - Math.floor(value);
}

function makeCloud(seed: number) {
  const stamp = new OffscreenCanvas(size, size);
  const ctx = stamp.getContext('2d')!;
  const pixels = ctx.createImageData(size, size);
  const density = new Float32Array(size * size);
  // Large overlapping billows make up the body. Smaller ones break up the rim.
  for (let i = 0; i < 60; i++) {
    const n = i * 17 + seed;
    const angle = noise(n) * tau;
    const spread = size * noise(n + 1) ** 0.48 * (i < 12 ? 0.21 : 0.32);
    const cx = size * 0.5 + Math.cos(angle) * spread;
    const cy = size * 0.5 + Math.sin(angle) * spread;
    const radius = (i < 12 ? 0.21 : 0.069) * size * (0.72 + noise(n + 2) * 0.72);
    for (let y = Math.max(0, Math.floor(cy - radius)); y < Math.min(size, cy + radius); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x < Math.min(size, cx + radius); x++) {
        const d = 1 - ((x - cx) ** 2 + (y - cy) ** 2) / (radius * radius);
        if (d > 0) density[y * size + x] += d * d * (i < 12 ? 0.74 : 0.31);
      }
    }
  }
  for (let i = 0; i < density.length; i++) {
    const d = density[i];
    if (!d) continue;
    const y = Math.floor(i / size),
      x = i % size;
    const falloff = Math.min(1, x / 6, y / 6, (size - x) / 6, (size - y) / 6);
    const light = Math.tanh(((density[i + size + 1] ?? d) - (density[i - size - 1] ?? d)) * 2.9);
    const lum = 148 + light * 34 + (1 - y / size) * 38 + 10 * (noise(i) - 0.5);
    pixels.data[i * 4] = lum * 0.95;
    pixels.data[i * 4 + 1] = lum * 1.025;
    pixels.data[i * 4 + 2] = lum * 1.085;
    pixels.data[i * 4 + 3] = 255 * (1 - Math.exp(-2.55 * d)) * falloff;
  }
  ctx.putImageData(pixels, 0, 0);
  return stamp;
}
export function cloudStamp(index: number) {
  const id = index % 4;
  return (stamps[id] ??= makeCloud(117 * id));
}
