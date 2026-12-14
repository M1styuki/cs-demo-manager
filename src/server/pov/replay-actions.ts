import { GrenadeName } from 'csdm/common/types/counter-strike';
import type { Activation, ReplayActions, Utility } from 'csdm/common/pov';
import { fetchGrenadeTimelines } from 'csdm/node/database/grenade-position/fetch-grenade-timelines';
import { fetchInfernoTimelines } from 'csdm/node/database/inferno-position/fetch-inferno-timelines';
import { fetchHeGrenadesExplode } from 'csdm/node/database/he-grenade-exploded/fetch-he-grenades-explode';
import { fetchDecoysStart } from 'csdm/node/database/decoy-started/fetch-decoys-start';
import { fetchSmokesStart } from 'csdm/node/database/smoke-started/fetch-smokes-start';
import { fetchFlashbangsExplode } from 'csdm/node/database/flashbang-exploded/fetch-flashbangs-explode';

const kinds: Record<GrenadeName, Utility> = {
  [GrenadeName.Smoke]: 'smoke',
  [GrenadeName.Flashbang]: 'flash',
  [GrenadeName.HE]: 'frag',
  [GrenadeName.Decoy]: 'decoy',
  [GrenadeName.Molotov]: 'fire',
  [GrenadeName.Incendiary]: 'fire',
};

type Source = Pick<Activation, 'tick' | 'x' | 'y' | 'z'> & { projectileId: string; grenadeId: string };
function actions(rows: Source[], kind: Utility): Activation[] {
  return rows.map(({ tick, x, y, z, projectileId, grenadeId }) => ({
    kind,
    tick,
    x,
    y,
    z,
    id: projectileId || grenadeId,
  }));
}

// Only transfer display data for this round. Positions, timing and area outlines
// are produced by the demo parser and can also be read from a cached analysis.
export async function fetchReplayUtility(
  checksum: string,
  roundNumber: number,
): Promise<Pick<ReplayActions, 'flights' | 'fires' | 'activations'>> {
  const [flights, fires, smokes, flashes, frags, decoys] = await Promise.all([
    fetchGrenadeTimelines(checksum, roundNumber),
    fetchInfernoTimelines(checksum, roundNumber),
    fetchSmokesStart(checksum, roundNumber),
    fetchFlashbangsExplode(checksum, roundNumber),
    fetchHeGrenadesExplode(checksum, roundNumber),
    fetchDecoysStart(checksum, roundNumber),
  ]);
  return {
    flights: flights
      .filter((f) => f.positions.length > 0 && kinds[f.grenadeName])
      .map((f) => ({ id: f.projectileId || f.grenadeId, kind: kinds[f.grenadeName], positions: f.positions })),
    activations: [
      ...actions(smokes, 'smoke'),
      ...actions(flashes, 'flash'),
      ...actions(frags, 'frag'),
      ...actions(decoys, 'decoy'),
    ].sort((a, b) => a.tick - b.tick),
    fires: fires.map(({ z, convexHulls }) => ({ z, convexHulls })),
  };
}
