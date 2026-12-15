import React from 'react';
import { Crosshair, X } from 'lucide-react';
import type { Utility } from 'csdm/common/pov';
import { WeaponName } from 'csdm/common/types/counter-strike';
import { gameIcon } from './game-icons';
import type { Objective } from './replay-model';

// The same silhouettes are used on the map, in the feed, and on the ruler.
export function GameGlyph({ name, size = 18 }: { name: string; size?: number }) {
  const url = gameIcon(name);
  if (!url) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      style={{ mask: 'url("' + url + '") center / contain no-repeat' }}
    >
      <rect width="32" height="32" fill="currentColor" />
    </svg>
  );
}

export function EliminationIcon({ death = false, size = 18 }: { death?: boolean; size?: number }) {
  if (death) {
    return (
      <X data-death-mark="" aria-hidden="true" size={size} viewBox="2 2 20 20" strokeWidth={4} strokeLinecap="butt" />
    );
  }
  return <Crosshair data-kill-mark="" aria-hidden="true" size={size} strokeWidth={2.65} />;
}

const objectiveIcon: Record<Objective['kind'], string> = {
  plant: WeaponName.Bomb,
  defuse: WeaponName.DefuseKit,
  explode: 'explosion',
};

export function ObjectiveIcon({ kind, size = 18 }: { kind: Objective['kind']; size?: number }) {
  return <GameGlyph name={objectiveIcon[kind]} size={size} />;
}

export const utilityColor: Record<Utility, string> = {
  smoke: '#b8d9f3',
  flash: '#fff4b2',
  frag: '#ff8977',
  fire: '#ffab57',
  decoy: '#c1adff',
};
const utilityIcon: Record<Utility, WeaponName> = {
  smoke: WeaponName.Smoke,
  flash: WeaponName.Flashbang,
  frag: WeaponName.HEGrenade,
  fire: WeaponName.Molotov,
  decoy: WeaponName.Decoy,
};

export function UtilitySymbol({ kind }: { kind: Utility }) {
  return (
    <g transform="translate(-6 -6)" color={utilityColor[kind]}>
      <GameGlyph name={utilityIcon[kind]} size={12} />
    </g>
  );
}
