import { describe, expect, it } from 'vite-plus/test';
import { demoDate, demoLength, folderName, libraryMatches, mapTitle } from './library-model';

const first = {
  name: 'match10',
  mapName: 'de_dust2',
  filePath: 'X:\\CS\\demo\\match10.dem',
  date: '2025-08-03',
  tickCount: 1280,
  tickrate: 64,
  duration: 0,
};
const second = {
  ...first,
  name: 'match2',
  mapName: 'de_nuke',
  filePath: 'X:/CS/demo2/match2.dem',
  date: '2025-08-01',
  duration: 210,
  tickrate: 0,
};
const third = {
  ...first,
  name: 'match3',
  mapName: 'workshop/old_town_v2',
  filePath: 'X:/CS/demo/group/match3.dem',
  date: '2025-08-02',
};
const list = [first, second, third];

describe('Library browser', () => {
  it('distinguishes neighboring folders, including case and separator changes on Windows', () => {
    expect(libraryMatches(list, '', { folder: 'x:/cs/DEMO/' }, 'latestFirst')).toEqual([first, third]);
    expect(folderName('X:\\CS\\demo\\')).toBe('demo');
    expect(folderName('/home/me/demos/')).toBe('demos');
  });
  it('matches the map title, original key and file name together', () => {
    expect(mapTitle('de_dust2')).toBe('Dust 2');
    expect(mapTitle('de_nuke')).toBe('Nuke');
    expect(mapTitle(third.mapName)).toBe(third.mapName);
    expect(libraryMatches(list, ' dust 2 10.dem ', {}, 'latestFirst')).toEqual([first]);
    expect(libraryMatches(list, 'DE_DUST2', {}, 'latestFirst')).toEqual([first]);
    expect(libraryMatches(list, '10', { map: 'de_nuke' }, 'latestFirst')).toEqual([]);
  });
  it('shows local demo dates and matches the same date and time in search', () => {
    const dated = { ...first, date: '2026-10-11T00:28:32' };
    expect(demoDate(dated.date)).toBe('2026-10-11 00:28');
    for (const query of ['2026-10-11', 'Dust 2 10/11', '2026.10.11 00:28']) {
      expect(libraryMatches([dated, second], query, {}, 'latestFirst')).toEqual([dated]);
    }
    expect(demoDate('')).toBe('');
    expect(demoDate('invalid')).toBe('');
    expect(libraryMatches([{ ...dated, date: '' }], 'match10.dem', {}, 'latestFirst')).toHaveLength(1);
  });
  it('sorts by name, date and duration without reordering the scan', () => {
    expect(libraryMatches(list, '', {}, 'fileName')).toEqual([second, third, first]);
    expect(libraryMatches(list, '', {}, 'oldestFirst')).toEqual([second, third, first]);
    expect(libraryMatches(list, '', {}, 'longestFirst')).toEqual([second, first, third]);
    expect(demoLength(first)).toBe(20);
    expect(demoLength(second)).toBe(210);
    expect(list).toEqual([first, second, third]);
  });
});
