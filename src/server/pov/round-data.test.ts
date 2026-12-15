import { describe, expect, it } from 'vite-plus/test';
import { TeamNumber, WeaponName } from 'csdm/common/types/counter-strike';
import type { Match } from 'csdm/common/types/match';
import { indexRounds } from './round-data';

const ct = TeamNumber.CT,
  t = TeamNumber.T;
const shot = {
  tick: 25,
  playerSteamId: '76561198000000001',
  roundNumber: 1,
  weaponId: '23',
  weaponName: WeaponName.AK47,
  x: 10,
  y: 20,
  z: 0,
  playerYaw: 95,
};
const damage = {
  tick: 25,
  roundNumber: 1,
  weaponUniqueId: '23',
  weaponName: WeaponName.AK47,
  attackerSteamId: '76561198000000001',
  attackerSide: ct,
  victimSteamId: '76561198000000002',
  victimSide: t,
  victimHealth: 70,
  victimNewHealth: 0,
  healthDamage: 57,
  armorDamage: 5,
};
const kill = {
  tick: 25,
  roundNumber: 1,
  killerSteamId: '76561198000000001',
  killerSide: ct,
  victimSteamId: '76561198000000002',
  victimSide: t,
};
function match() {
  return {
    rounds: [
      { number: 2, startTick: 100 },
      { number: 1, startTick: 0 },
    ],
    players: ['76561198000000001', '76561198000000002', '76561198000000003'].map((steamId) => ({ steamId })),
    playersEconomies: [
      { playerSteamId: '76561198000000001', playerSide: ct, roundNumber: 1 },
      { playerSteamId: '76561198000000002', playerSide: t, roundNumber: 1 },
      { playerSteamId: '76561198000000001', playerSide: t, roundNumber: 2 },
      { playerSteamId: '76561198000000003', playerSide: ct, roundNumber: 2 },
    ],
    shots: [shot],
    damages: [damage],
    kills: [kill],
  } as unknown as Match;
}

describe('round action index', () => {
  it('keeps the same team during a missing snapshot across a side swap', () => {
    const data = match();
    const [second, first] = data.rounds;
    data.rounds = [
      { ...second, teamASide: t, teamBSide: ct },
      { ...first, teamASide: ct, teamBSide: t },
      { ...second, number: 3, teamASide: ct, teamBSide: t },
    ];
    const rounds = indexRounds(data);
    expect(rounds.get(2)?.playerSides['76561198000000002']).toBe(ct);
    expect(rounds.get(3)?.playerSides['76561198000000001']).toBe(ct);
    expect(rounds.get(3)?.playerSides['76561198000000003']).toBe(t);
  });

  it('preserves actual observations and leaves conflicting or unassigned teams unresolved', () => {
    const data = match();
    const [second, first] = data.rounds;
    data.rounds = [
      { ...first, teamASide: ct, teamBSide: t },
      { ...second, teamASide: ct, teamBSide: t },
      { ...second, number: 3, teamASide: t, teamBSide: ct },
      { ...second, number: 4, teamASide: t, teamBSide: t },
    ];
    const rounds = indexRounds(data);
    expect(rounds.get(1)?.playerSides['76561198000000001']).toBe(ct);
    expect(rounds.get(2)?.playerSides['76561198000000001']).toBe(t);
    expect(rounds.get(3)?.playerSides['76561198000000001']).toBeUndefined();
    expect(rounds.get(4)?.playerSides['76561198000000002']).toBeUndefined();
  });

  it('includes only exact shot matches and keeps multiple confirmed targets together', () => {
    const data = match();
    data.damages = [
      { ...damage, tick: 24, victimSteamId: '76561198000000004' },
      { ...damage, roundNumber: 2, victimSteamId: '76561198000000005' },
      { ...damage, attackerSteamId: '76561198000000009', victimSteamId: '76561198000000006' },
      { ...damage, weaponUniqueId: '24', victimSteamId: '76561198000000007' },
      { ...damage, weaponName: WeaponName.HEGrenade, victimSteamId: '76561198000000008' },
      damage,
      { ...damage, victimSteamId: '76561198000000003' },
      damage,
    ] as Match['damages'];
    data.shots.push({ ...data.shots[0], weaponName: WeaponName.Smoke });
    const round = indexRounds(data).get(1)!;
    expect(round.shots).toEqual([
      {
        tick: 25,
        player: '76561198000000001',
        origin: { x: 10, y: 20, z: 0, yaw: 95 },
        victims: ['76561198000000002', '76561198000000003'],
      },
    ]);
    expect(round.damage[0]).toMatchObject({ victim: '76561198000000004', before: 70, after: 0 });
  });
  it('does not guess if several shots could have caused damage', () => {
    const data = match();
    data.shots.push({ ...data.shots[0] });
    expect(
      indexRounds(data)
        .get(1)
        ?.shots.every((s) => !s.victims),
    ).toBe(true);
  });
  it('makes kills, deaths and damage seekable, with no information from future rounds', () => {
    const data = match();
    data.damages.push({ ...data.damages[0], victimSteamId: '76561198000000003', victimSide: ct });
    data.damages.push({ ...data.damages[0], victimSteamId: '76561198000000001', victimSide: ct });
    data.damages.push({
      ...data.damages[0],
      roundNumber: 2,
      tick: 110,
      attackerSteamId: '76561198000000003',
      victimSteamId: '76561198000000001',
      healthDamage: 99,
    });
    data.kills.push({
      ...data.kills[0],
      roundNumber: 2,
      tick: 124,
      killerSteamId: '76561198000000001',
      victimSteamId: '76561198000000001',
      killerSide: t,
      victimSide: t,
    });
    const rounds = indexRounds(data);
    expect(rounds.get(1)?.scores?.['76561198000000001']).toEqual([
      { tick: 0, kills: 0, deaths: 0, adr: 0 },
      { tick: 25, kills: 1, deaths: 0, adr: 57 },
    ]);
    expect(rounds.get(1)?.scores?.['76561198000000002'].at(-1)?.deaths).toBe(1);
    expect(rounds.get(2)?.scores?.['76561198000000001']).toEqual([
      { tick: 100, kills: 1, deaths: 0, adr: 28.5 },
      { tick: 124, kills: 1, deaths: 1, adr: 28.5 },
    ]);
    expect(rounds.get(2)?.scores?.['76561198000000003'].at(-1)?.adr).toBe(70);
    expect(rounds.get(1)?.playerSides['76561198000000001']).toBe(ct);
    expect(rounds.get(2)?.playerSides['76561198000000001']).toBe(t);
  });
});
