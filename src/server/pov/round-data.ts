import { GrenadeName, TeamNumber, WeaponName } from 'csdm/common/types/counter-strike';
import type { Match } from 'csdm/common/types/match';
import type { ReplayDamage, ReplayShot, ReplayScore } from 'csdm/common/pov';

import { scoreRounds } from './player-scores';

type RoundData = {
  scores?: Record<string, ReplayScore[]>;
  playerSides: Record<string, TeamNumber>;
  shots: ReplayShot[];
  damage: ReplayDamage[];
};

const excluded = new Set<string>([
  ...Object.values(GrenadeName),
  WeaponName.Knife,
  WeaponName.Unknown,
  WeaponName.World,
  WeaponName.Bomb,
]);

// These rows are already loaded on opening the match. Keep only the small
// per-round records the replay uses. No additional requests when scrubbing.
export function indexRounds(
  match: Pick<Match, 'playersEconomies' | 'shots' | 'damages' | 'rounds' | 'players' | 'kills'>,
) {
  const rounds = new Map<number, RoundData>();
  const get = (number: number) => {
    let row = rounds.get(number);
    if (!row) {
      row = { playerSides: {}, shots: [], damage: [] };
      rounds.set(number, row);
    }
    return row;
  };
  for (const { playerSide, playerSteamId, roundNumber } of match.playersEconomies) {
    if ((playerSide === TeamNumber.CT || playerSide === TeamNumber.T) && /^[1-9]\d+$/.test(playerSteamId))
      get(roundNumber).playerSides[playerSteamId] = playerSide;
  }
  for (const [number, scores] of scoreRounds(match)) get(number).scores = scores;
  const pending = new Map<string, { id: string; shot: ReplayShot }[]>();
  const key = (n: number, tick: number, id: string, name: string) => [n, tick, id, name].join('/');
  for (const s of match.shots) {
    if (excluded.has(s.weaponName)) continue;
    const shot: ReplayShot = {
      tick: s.tick,
      player: s.playerSteamId,
      origin: { x: s.x, y: s.y, z: s.z, yaw: s.playerYaw },
    };
    get(s.roundNumber).shots.push(shot);
    const k = key(s.roundNumber, s.tick, s.playerSteamId, s.weaponName);
    const group = pending.get(k) ?? [];
    group.push({ id: s.weaponId, shot });
    pending.set(k, group);
  }
  for (const d of match.damages) {
    if (d.healthDamage <= 0 && d.armorDamage <= 0) continue;
    const target = d.victimSteamId;
    get(d.roundNumber).damage.push({ tick: d.tick, victim: target, before: d.victimHealth, after: d.victimNewHealth });
    // A line crossing a badge is not evidence of a hit. Match the recorded
    // events, allowing for multiple victims or damage rows from the same shot.
    const candidates = pending.get(key(d.roundNumber, d.tick, d.attackerSteamId, d.weaponName));
    if (!candidates || !target || target === '0' || target === d.attackerSteamId) continue;
    const matches = candidates.filter(
      ({ id }) => !id || id === '0' || !d.weaponUniqueId || d.weaponUniqueId === '0' || id === d.weaponUniqueId,
    );
    if (matches.length !== 1) continue;
    const shot = matches[0].shot;
    shot.victims ??= [];
    if (!shot.victims.includes(target)) shot.victims.push(target);
  }
  for (const { shots, damage } of rounds.values()) {
    shots.sort((a, b) => a.tick - b.tick);
    damage.sort((a, b) => a.tick - b.tick);
  }
  return rounds;
}
