import { clamp, heat, noise, size, smooth, turbulence, type EffectTexture } from './radar-texture';

type Plume = {
  seed: number;
  age: number;
  remaining: number;
  kind: 'smoke' | 'dust' | 'mist';
};

// Advect the broad banks and the fine wisps at different speeds. Dissipation
// eats into the thin edges before the dense core. Nothing rotates as a unit.
export function shadeCloud({ density, pixels }: EffectTexture, { seed, age, remaining, kind }: Plume) {
  const smoke = kind === 'smoke';
  const dust = kind === 'dust';
  const progress = age / (age + remaining);
  const clock = smoke ? age : Math.sqrt(progress) * 3.8;
  const drift = clock * 4.1;
  const a = noise(seed) * 128;
  const b = noise(seed + 31) * 128;
  const erosion = smoke ? smooth(1 - remaining / 2.6) : progress * progress;
  const step = 2 / size;
  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) * step - 1;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * step - 1;
      const r2 = u * u + v * v;
      const i = y * size + x;
      if (r2 >= 1) {
        density[i] = 0;
        continue;
      }
      const billow = turbulence(x * 1.24 + a + drift * 0.26, y * 1.22 + b + drift);
      const cross = turbulence(y * 1.85 + a - drift * 0.72, x * 1.76 + b + drift * 0.36 + 13 * billow);
      const wisp = turbulence(x * 3.6 - b + 17 * cross, y * 3.2 + a + drift * 2.15 - 12 * billow);
      const body = 0.61 - r2 + 0.41 * billow + 0.33 * cross + 0.17 * wisp;
      density[i] = Math.max(0, (body - erosion * (0.5 + 0.9 * cross)) * smooth((1 - r2) * 6));
    }
  }

  // Two lengths of shadow give folds local contrast while keeping the light
  // source at the top left, even as the whole cloud expands and rolls.
  const stride = size + 1;
  const hot = dust ? 1 - smooth((progress - 0.06) / 0.38) : 0;
  for (let i = 0; i < density.length; i++) {
    const d = density[i],
      offset = i * 4;
    if (d <= 0) {
      pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = pixels[offset + 3] = 0;
      continue;
    }
    const local = (density[i + stride] ?? 0) - (density[i - stride] ?? 0);
    const shadow = Math.max(0, (density[i - stride * 5] ?? 0) - d);
    const diffuse = clamp(0.56 + local * 1.54 - shadow * 1.23 - (Math.floor(i / size) / size - 0.5) * 0.6);
    const opacity = smooth(d / 0.3);
    if (dust) {
      const energy = hot * (d * 1.62 + local * 0.92);
      // Blend dying embers into the ash without a hard red contour.
      const ash = 34 + diffuse * 86;
      const ember = smooth((energy - 0.09) * 3.3);
      heat(pixels, offset, energy, opacity);
      pixels[offset] = (ash + 18 + 132 * energy) * (1 - ember) + pixels[offset] * ember;
      pixels[offset + 1] = (ash + 7) * (1 - ember) + pixels[offset + 1] * ember;
      pixels[offset + 2] = (ash - 1) * (1 - ember) + pixels[offset + 2] * ember;
      pixels[offset + 3] = (234 + 21 * ember) * opacity;
    } else {
      const value = smoke ? 86 + 134 * diffuse + 13 * d : 200 + 50 * diffuse;
      pixels[offset] = value * 0.94;
      pixels[offset + 1] = value;
      pixels[offset + 2] = value + 13;
      pixels[offset + 3] = (smoke ? 251 : 158) * opacity;
    }
  }
}
