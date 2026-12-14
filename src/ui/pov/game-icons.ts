/// <reference types="vite-plus/client" />
import { WeaponName } from 'csdm/common/types/counter-strike';

// Only resolve icons from the bundled viewer assets, never a path supplied by a demo.
const files = import.meta.glob<string>(
  [
    '../icons/weapons/*-icon.svg',
    '../icons/elimination-icon.svg',
    '../icons/elimination-headshot-icon.svg',
    '../icons/headshot-icon.svg',
    '../icons/explosion-icon.svg',
    '../icons/armor-icon.svg',
    '../icons/armor-with-helmet-icon.svg',
    '../icons/blind-icon.svg',
    '../icons/flashbang-assist-icon.svg',
    '../icons/times-circle.svg',
    '../icons/counter-terrorist-icon.svg',
    '../icons/terrorist-icon.svg',
  ],
  { eager: true, import: 'default', query: '?url' },
);

function normalize(value: string) {
  return value.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
}
const symbols = new Map(
  Object.entries(files).map(([path, url]) => [
    normalize(
      path
        .split('/')
        .at(-1)!
        .replace(/(-icon)?\.svg$/, ''),
    ),
    url,
  ]),
);
const aliases: Partial<Record<WeaponName, string>> = {
  [WeaponName.CZ75]: 'cz75a',
  [WeaponName.DualBerettas]: 'dual-elite',
  [WeaponName.PPBizon]: 'bizon',
  [WeaponName.DefuseKit]: 'defuser',
  [WeaponName.Helmet]: 'armor-with-helmet',
  [WeaponName.Kevlar]: 'armor',
};
const equipment = new Map<string, string>();
for (const [id, value] of Object.entries(WeaponName)) {
  const icon = symbols.get(normalize(aliases[value] ?? value)) ?? symbols.get(normalize(id));
  if (icon) equipment.set(value, icon);
}

export function gameIcon(name: string) {
  return equipment.get(name) ?? symbols.get(normalize(name));
}
