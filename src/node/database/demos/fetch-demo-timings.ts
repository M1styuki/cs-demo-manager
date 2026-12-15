import { db } from 'csdm/node/database/database';

// Studio scans deliberately leave demo_paths untouched. An analysis can
// therefore exist even when the directory entry came from the file header.
export async function fetchDemoTimings(checksums: string[]) {
  const rows = await db
    .selectFrom('demos')
    .innerJoin('matches', 'matches.checksum', 'demos.checksum')
    .select(['demos.checksum', 'demos.tick_count as tickCount', 'demos.tickrate'])
    .where('demos.checksum', 'in', checksums)
    .where('demos.tick_count', '>', 0)
    .execute();
  return new Map(rows.map(({ checksum, tickCount, tickrate }) => [checksum, { tickCount, tickrate }]));
}
