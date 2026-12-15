import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { Game } from 'csdm/common/types/counter-strike';
import { fetchDemosTable } from './fetch-demos-table';
import { fetchDemoTimings } from './fetch-demo-timings';
import { insertDemos } from './insert-demos';
import { getDemosFilePathsToLoad } from 'csdm/node/demo/get-demos-file-paths-to-load';
import { listDemoFiles } from 'csdm/node/demo/find-demos-in-folders';
import type { DemosTableFilter } from './demos-table-filter';

vi.mock('csdm/node/demo/get-demo-checksum-from-demo-path', () => ({
  getDemoChecksumFromDemoPath: () => Promise.resolve('a'),
}));
vi.mock('csdm/node/demo/get-demo-from-file-path', () => ({
  getDemoFromFilePath: (filePath: string) => Promise.resolve({ filePath, game: Game.CS2, checksum: 'a' }),
}));
vi.mock('csdm/node/settings/get-settings', () => ({
  getSettings: () => Promise.resolve({ folders: [{ path: 'library' }] }),
}));
vi.mock('csdm/node/demo/find-demos-in-folders', () => ({
  listDemoFiles: vi.fn(() => Promise.resolve(['library/test.dem'])),
}));
vi.mock('csdm/node/demo/get-demos-file-paths-to-load', () => ({
  getDemosFilePathsToLoad: vi.fn(() => Promise.resolve(['archive.dem'])),
}));
vi.mock('./fetch-demos-by-file-paths', () => ({ fetchDemosByFilePaths: () => Promise.resolve([]) }));
vi.mock('./fetch-demo-timings', () => ({ fetchDemoTimings: vi.fn(() => Promise.resolve(new Map())) }));
vi.mock('./insert-demos', () => ({ insertDemos: vi.fn() }));
vi.mock('csdm/node/database/tags/fetch-checksum-tags', () => ({ fetchChecksumTags: () => Promise.resolve([]) }));
vi.mock('csdm/node/database/comments/fetch-comments', () => ({ fetchComments: () => Promise.resolve([]) }));

describe('recording library scans', () => {
  const filter: DemosTableFilter = {
    games: [Game.CS2],
    tagIds: [],
    types: [],
    sources: [],
    startDate: undefined,
    endDate: undefined,
    analysisStatus: 'all',
  };
  const options = { onProgress: vi.fn() };
  beforeEach(() => vi.clearAllMocks());
  it('shows the original without re-importing it or extracting archives on subsequent scans', async () => {
    for (let i = 0; i < 2; i++) {
      const rows = await fetchDemosTable({ ...filter, readOnlyScan: true }, options);
      expect(rows.map((demo) => demo.filePath)).toEqual(['library/test.dem']);
    }
    expect(listDemoFiles).toHaveBeenCalledWith([{ path: 'library' }]);
    expect(getDemosFilePathsToLoad).not.toHaveBeenCalled();
    expect(insertDemos).not.toHaveBeenCalled();
  });
  it('uses cached playback timing on a read-only scan and forgets it after cleanup', async () => {
    vi.mocked(fetchDemoTimings).mockResolvedValueOnce(new Map([['a', { tickCount: 640, tickrate: 64 }]]));
    const scan = { ...filter, readOnlyScan: true };
    const [cached] = await fetchDemosTable(scan, options);
    expect(fetchDemoTimings).toHaveBeenCalledWith(['a']);
    expect(cached).toMatchObject({ tickCount: 640, tickrate: 64 });
    const [cleared] = await fetchDemosTable(scan, options);
    expect(cleared.tickCount).toBeUndefined();
    expect(insertDemos).not.toHaveBeenCalled();
  });
  it('leaves the normal import path available outside the recording library', async () => {
    const rows = await fetchDemosTable(filter, options);
    expect(rows.map((demo) => demo.filePath)).toEqual(['archive.dem']);
    expect(insertDemos).toHaveBeenCalledWith(rows);
    expect(fetchDemoTimings).not.toHaveBeenCalled();
    expect(listDemoFiles).not.toHaveBeenCalled();
  });
});
