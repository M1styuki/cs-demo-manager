import type { Demo } from 'csdm/common/types/demo';

export const orderOptions = ['latestFirst', 'oldestFirst', 'longestFirst', 'fileName'] as const;
export type LibraryOrder = (typeof orderOptions)[number];
export type LibraryFilter = { map?: string; folder?: string };

export function mapTitle(map: string) {
  if (!/^(de|cs|ar)_[a-z0-9]+$/.test(map)) return map;
  return (map[3].toUpperCase() + map.slice(4)).replace(/(\D)(\d+)$/, '$1 $2');
}

export function folderName(path: string) {
  return (
    path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1) || path
  );
}

export function demoLength(d: Pick<Demo, 'duration' | 'tickCount' | 'tickrate'>) {
  return d.tickrate > 0 && d.tickCount >= d.tickrate ? d.tickCount / d.tickrate : Math.max(0, d.duration || 0);
}

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
function inFolder(file: string, folder: string) {
  const normalized = (s: string) => s.replaceAll('\\', '/').replace(/\/+$/, '');
  const path = normalized(file);
  const prefix = normalized(folder) + '/';
  return /^(?:[a-zA-Z]:|\/\/)/.test(prefix)
    ? path.toLowerCase().startsWith(prefix.toLowerCase())
    : path.startsWith(prefix);
}
type Entry = Pick<Demo, 'date' | 'filePath' | 'mapName' | 'name' | 'duration' | 'tickCount' | 'tickrate'>;
export function libraryMatches<T extends Entry>(list: T[], query: string, filter: LibraryFilter, order: LibraryOrder) {
  const words = query.trim().toLowerCase().split(/\s+/);
  const visible = list.filter((d) => {
    if (filter.map && d.mapName !== filter.map) return false;
    if (filter.folder && !inFolder(d.filePath, filter.folder)) return false;
    if (!words[0]) return true;
    const text = [d.name + '.dem', d.mapName, mapTitle(d.mapName)].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return visible.sort((a, b) => {
    if (order === 'fileName') return collator.compare(a.name, b.name);
    if (order === 'longestFirst') {
      const delta = demoLength(b) - demoLength(a);
      if (delta) return delta;
    }
    const recent = b.date.localeCompare(a.date);
    return (order === 'oldestFirst' ? -recent : recent) || collator.compare(a.name, b.name);
  });
}
