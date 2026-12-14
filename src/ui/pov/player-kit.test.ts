import { describe, expect, it } from 'vite-plus/test';
import { WeaponName as W } from 'csdm/common/types/counter-strike';
import type { PlayerState } from 'csdm/common/types/player-state';
import { gameIcon } from './game-icons';
import { healthLevel, playerKit } from './player-kit';

describe('player equipment and vitals', () => {
  it('resolves every supported item from the existing asset set', () => {
    const missing = Object.values(W).filter((id) => id !== W.Unknown && !gameIcon(id));
    expect(missing).toEqual([]);
    for (const icon of [
      'flashbang-assist',
      'elimination-headshot',
      'explosion',
      'terrorist',
      'counter-terrorist',
      'blind',
      'headshot',
      'times-circle',
    ])
      expect(gameIcon(icon)).toBeTruthy();
    expect(gameIcon('../../untrusted.svg')).toBeUndefined();
  });
  it('keeps duplicate grenades, armor and kit in their own slots', () => {
    const state = {
      rifles: ' ' + W.AK47,
      pistols: W.USP,
      smgs: W.MP9,
      heavy: '',
      equipments: W.Zeus,
      activeWeaponName: W.MP9,
      grenades: [W.Flashbang, W.Flashbang, W.Smoke, W.Molotov].join(', '),
      hasHelmet: true,
      armor: 72,
      hasDefuseKit: true,
      hasBomb: false,
    } as PlayerState;
    expect(playerKit(state)).toEqual({
      armor: W.Helmet,
      main: W.MP9,
      sidearm: W.USP,
      other: W.Zeus,
      special: W.DefuseKit,
      grenades: [W.Flashbang, W.Flashbang, W.Smoke, W.Molotov],
    });
    expect(playerKit({ ...state, hasHelmet: false, hasBomb: true })).toMatchObject({
      armor: W.Kevlar,
      special: W.Bomb,
    });
    expect(playerKit({ ...state, hasHelmet: false, armor: 0 }).armor).toBeUndefined();
  });
  it('fills a circle by health area and clamps out of range values', () => {
    expect(healthLevel(-20)).toBe(1);
    expect(healthLevel(160)).toBe(0);
    for (let health = 0; health <= 100; health++) {
      const y = healthLevel(health) * 2 - 1;
      const ratio = (Math.acos(y) - y * Math.sqrt(1 - y * y)) / Math.PI;
      expect(ratio).toBeCloseTo(health / 100, 5);
    }
  });
});
