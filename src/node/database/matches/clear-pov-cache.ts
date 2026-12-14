import { db } from 'csdm/node/database/database';

// The recorder owns the matches identified by its .sha256 markers. Foreign
// keys on round, position and event tables cascade from matches. Scanned but
// unopened demos have only a library index, with no match attached.
export async function clearPovCache(imports: string[], scanned: string[]) {
  const checksums = [...new Set([...imports, ...scanned])];
  if (!checksums.length) return;
  await db.transaction().execute(async (transaction) => {
    for (let i = 0; i < imports.length; i += 1000) {
      await transaction
        .deleteFrom('matches')
        .where('checksum', 'in', imports.slice(i, i + 1000))
        .execute();
    }
    for (let i = 0; i < checksums.length; i += 1000) {
      const batch = checksums.slice(i, i + 1000);
      // Leave another import alone if it shares a header but not a file digest.
      const occupied = new Set(
        (await transaction.selectFrom('matches').select('checksum').where('checksum', 'in', batch).execute()).map(
          (row) => row.checksum,
        ),
      );
      const keys = batch.filter((key) => !occupied.has(key));
      if (!keys.length) continue;
      for (const table of ['round_tags', 'checksum_tags', 'comments', 'demo_paths', 'demos'] as const) {
        await transaction.deleteFrom(table).where('checksum', 'in', keys).execute();
      }
    }
  });
}
