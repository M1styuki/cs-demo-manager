import { describe, expect, it } from 'vite-plus/test';
import { shadeCloud } from './radar-cloud';
import { shadeFire } from './radar-fire';
import { EffectTexture, size } from './radar-texture';

const plume = { seed: 947, kind: 'smoke', age: 1, remaining: 17 } as const;
const fire = { z: 0, points: [-70, -70, 84, -42, 73, 55, -40, 68], center: { x: 0, y: 0 }, age: 0.65, remaining: 3 };
function coverage(texture: EffectTexture) {
  let total = 0;
  for (let i = 3; i < texture.pixels.length; i += 4) total += texture.pixels[i];
  return total / (255 * size * size);
}

describe('replay effects', () => {
  it('reconstructs a tick exactly after another effect reuses the scratch buffer', () => {
    const texture = new EffectTexture();
    shadeCloud(texture, plume);
    const smoke = texture.pixels.slice();
    shadeFire(texture, fire);
    const flames = texture.pixels.slice();
    shadeCloud(texture, { ...plume, kind: 'mist', age: 0.1, remaining: 0.62 });
    shadeCloud(texture, plume);
    expect(texture.pixels.every((v, i) => v === smoke[i])).toBe(true);
    shadeFire(texture, fire);
    expect(texture.pixels.every((v, i) => v === flames[i])).toBe(true);
  });
  it('varies the edges and the internal shading before a cloud disperses', () => {
    const texture = new EffectTexture();
    shadeCloud(texture, plume);
    const mask = texture.pixels.slice();
    const full = coverage(texture);
    expect(full).toBeGreaterThan(0.19);
    expect(full).toBeLessThan(0.8);
    shadeCloud(texture, { ...plume, age: 2, remaining: 16 });
    expect(texture.pixels.some((v, i) => i % 4 === 3 && v !== mask[i])).toBe(true);
    expect(texture.pixels.some((v, i) => i % 4 === 0 && v !== mask[i])).toBe(true);
    shadeCloud(texture, { ...plume, age: 17.5, remaining: 0.5 });
    expect(coverage(texture)).toBeLessThan(full * 0.65);
  });
  it('animates the heat while keeping the same map anchors, even for a tiny outline', () => {
    const texture = new EffectTexture();
    const anchor = shadeFire(texture, fire);
    const first = texture.pixels.slice();
    expect(coverage(texture)).toBeGreaterThan(0);
    expect(shadeFire(texture, { ...fire, age: 1.1 })).toEqual(anchor);
    expect(texture.pixels.some((v, i) => v !== first[i])).toBe(true);
    const tiny = shadeFire(texture, { ...fire, points: [1, 1, 1, 2, 2, 2], center: { x: 1.5, y: 1.5 } });
    expect(tiny.cells).toEqual([{ x: 1.5, y: 1.5 }]);
    expect(coverage(texture)).toBeGreaterThan(0);
  });
  it('cools the burst from a warm core to neutral dust', () => {
    const texture = new EffectTexture();
    const bright = () => texture.pixels.filter((v, i) => i % 4 === 0 && v > 193 && texture.pixels[i + 3] > 180).length;
    shadeCloud(texture, { ...plume, kind: 'dust', age: 0.02, remaining: 0.83 });
    expect(bright()).toBeGreaterThan(0);
    shadeCloud(texture, { ...plume, kind: 'dust', age: 0.51, remaining: 0.34 });
    expect(bright()).toBe(0);
    expect(coverage(texture)).toBeGreaterThan(0);
  });
});
