import type { ReplayScore } from 'csdm/common/pov';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import type { Match } from 'csdm/common/types/match';

type Sample = { tick: number; player: string; kills?: number; deaths?: number; damage?: number };
type Totals = { kills: number; deaths: number; damage: number; rounds: number };

function enemy(source: string, target: string, from: TeamNumber, to: TeamNumber) {
  return (
    source !== target &&
    ((from === TeamNumber.CT && to === TeamNumber.T) || (from === TeamNumber.T && to === TeamNumber.CT))
  );
}

// Index only changes, not a snapshot per tick. Each round includes its initial
// values, so seeking directly into overtime never depends on previous playback.
export function scoreRounds(match: Pick<Match, 'kills' | 'damages' | 'playersEconomies' | 'rounds' | 'players'>) {
  const attendance = new Map<number, Set<string>>();
  const events = new Map<number, Sample[]>();
  const note = (round: number, player: string) => {
    const ids = attendance.get(round) ?? new Set<string>();
    ids.add(player);
    attendance.set(round, ids);
  };
  const add = (number: number, sample: Sample) => {
    if (!sample.player || sample.player === '0') return;
    const rows = events.get(number) ?? [];
    rows.push(sample);
    events.set(number, rows);
  };
  for (const p of match.playersEconomies) {
    if (p.playerSide === TeamNumber.CT || p.playerSide === TeamNumber.T) note(p.roundNumber, p.playerSteamId);
  }
  for (const k of match.kills) {
    const { tick, roundNumber: number } = k;
    add(number, { tick, player: k.victimSteamId, deaths: 1 });
    if (enemy(k.killerSteamId, k.victimSteamId, k.killerSide, k.victimSide))
      add(number, { tick, player: k.killerSteamId, kills: 1 });
  }
  for (const d of match.damages) {
    if (!enemy(d.attackerSteamId, d.victimSteamId, d.attackerSide, d.victimSide)) continue;
    // The damage record is per attacker. Simultaneous hits can share a
    // victim-health snapshot; its delta would count another player's damage.
    const damage = Math.min(d.healthDamage, d.victimHealth);
    if (damage > 0) add(d.roundNumber, { tick: d.tick, player: d.attackerSteamId, damage });
  }
  const totals = new Map<string, Totals>();
  const history = new Map<number, Record<string, ReplayScore[]>>();
  for (const round of match.rounds.toSorted((a, b) => a.startTick - b.startTick)) {
    const rows = events.get(round.number) ?? [];
    const players = attendance.get(round.number) ?? new Set(match.players.map((p) => p.steamId));
    for (const e of rows) players.add(e.player);
    const series: Record<string, ReplayScore[]> = {};
    const sample = (id: string, tick: number, score: Totals) => {
      const player = series[id];
      const point = {
        tick,
        kills: score.kills,
        deaths: score.deaths,
        adr: score.damage / score.rounds,
      };
      if (player.at(-1)?.tick === tick) player[player.length - 1] = point;
      else player.push(point);
    };
    for (const player of players) {
      if (!/^[1-9]\d+$/.test(player)) continue;
      const score = totals.get(player) ?? { kills: 0, deaths: 0, damage: 0, rounds: 0 };
      score.rounds++;
      totals.set(player, score);
      series[player] = [];
      sample(player, round.startTick, score);
    }
    for (const e of rows.sort((a, b) => a.tick - b.tick)) {
      const score = totals.get(e.player);
      if (!score) continue;
      score.kills += e.kills ?? 0;
      score.deaths += e.deaths ?? 0;
      score.damage += e.damage ?? 0;
      sample(e.player, Math.max(round.startTick, e.tick), score);
    }
    history.set(round.number, series);
  }
  return history;
}
