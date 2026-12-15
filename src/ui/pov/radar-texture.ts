// Effects sample the same periodic noise field at different scales and offsets.
// Motion comes exclusively from replay time. A seek never needs a warm-up pass.
export function noise(seed: number) {
  const n = Math.sin(seed * 75.371 + 13.129) * 43758.5453;
  return n - Math.floor(n);
}

export function clamp(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function smooth(t: number) {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
}

const period = 128;
const mask = period - 1;
function buildTurbulence() {
  const tile = new Float32Array(period * period);
  for (let step = 32, weight = 1; step >= 1; step /= 2, weight *= 0.58) {
    const count = period / step;
    const grid = Float32Array.from({ length: count * count }, (_, i) => noise(i + 457 * step) - 0.5);
    for (let y = 0; y < period; y++) {
      const row = Math.floor(y / step) * count;
      const next = (row + count) % grid.length;
      const v = smooth((y % step) / step);
      for (let x = 0; x < period; x++) {
        const left = Math.floor(x / step);
        const right = (left + 1) % count;
        const u = smooth((x % step) / step);
        const a = grid[row + left] * (1 - v) + grid[next + left] * v;
        const b = grid[row + right] * (1 - v) + grid[next + right] * v;
        tile[y * period + x] += (a + (b - a) * u) * weight;
      }
    }
  }
  return tile;
}
let tile: Float32Array | undefined;
export function turbulence(x: number, y: number) {
  const map = (tile ??= buildTurbulence());
  const ix = Math.floor(x),
    iy = Math.floor(y);
  const left = ix & mask,
    right = (ix + 1) & mask;
  const row = (iy & mask) * period,
    next = ((iy + 1) & mask) * period;
  const u = x - ix,
    v = y - iy;
  const a = map[row + left] * (1 - v) + map[next + left] * v;
  const b = map[row + right] * (1 - v) + map[next + right] * v;
  return a + (b - a) * u;
}

// The scratch space is bounded independently of the map, DPI and demo contents.
// Only the final small texture is uploaded. The radar itself is never read back.
export const size = 96;
export class EffectTexture {
  readonly density = new Float32Array(size * size);
  readonly pixels = new Uint8ClampedArray(size * size * 4);
  private surface?: { image: ImageData; painter: OffscreenCanvasRenderingContext2D };

  draw(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number) {
    const { image, painter } = (this.surface ??= {
      image: new ImageData(this.pixels, size, size),
      painter: new OffscreenCanvas(size, size).getContext('2d')!,
    });
    painter.putImageData(image, 0, 0);
    ctx.drawImage(painter.canvas, x, y, width, height);
  }
}

// Heat runs from deep orange through amber into a small ivory centre.
export function heat(pixels: Uint8ClampedArray, i: number, value: number, alpha: number) {
  const pale = smooth((value - 0.68) * 2.4);
  pixels[i] = 149 + 114 * smooth(value * 2.1);
  pixels[i + 1] = 38 + 201 * smooth((value - 0.16) * 1.12);
  pixels[i + 2] = 11 + 48 * value + 112 * pale;
  pixels[i + 3] = 255 * clamp(alpha);
}
