import { WeaponName } from 'csdm/common/types/counter-strike';
import type { PlayerState } from 'csdm/common/types/player-state';

function unpack(text: string) {
  return text
    ? text
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
}

export function playerKit(state: PlayerState) {
  const main = [...unpack(state.rifles), ...unpack(state.smgs), ...unpack(state.heavy)];
  const pistols = unpack(state.pistols);
  const held = (names: string[]) => names.find((n) => n === state.activeWeaponName) ?? names[0];
  const special = state.hasBomb ? WeaponName.Bomb : state.hasDefuseKit ? WeaponName.DefuseKit : undefined;
  const armor = state.hasHelmet ? WeaponName.Helmet : state.armor > 0 ? WeaponName.Kevlar : undefined;
  return {
    main: held(main),
    sidearm: held(pistols),
    special,
    armor,
    grenades: unpack(state.grenades).slice(0, 4),
    other: unpack(state.equipments).find((n) => n === WeaponName.Zeus),
  };
}

// The circular segment (not its height) represents the remaining fraction.
// This lookup is shared by every badge and is independent of playback speed.
const waterlines = Array.from({ length: 101 }, (_, hp) => {
  if (hp === 0 || hp === 100) return 1 - hp / 100;
  let lo = -1,
    hi = 1;
  for (let i = 0; i < 18; i++) {
    const y = (lo + hi) / 2;
    const part = (Math.acos(y) - y * Math.sqrt(1 - y * y)) / Math.PI;
    if (part > hp / 100) lo = y;
    else hi = y;
  }
  return (1 + (lo + hi) / 2) / 2;
});

export function healthLevel(health: number) {
  return waterlines[Math.min(100, Math.max(0, Math.round(health)))] ?? 1;
}
