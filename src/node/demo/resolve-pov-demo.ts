import fs from 'node:fs/promises';
import path from 'node:path';
import type { LibraryDemo } from 'csdm/common/pov';
import { getSettings } from 'csdm/node/settings/get-settings';
import { getDemoChecksumFromDemoPath } from './get-demo-checksum-from-demo-path';

import type { Folder } from 'csdm/node/settings/settings';
function inside(root: string, source: string, recursive: boolean) {
  const relative = path.relative(root, source);
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative) &&
    (recursive || path.dirname(relative) === '.')
  );
}

// Check both the scanned path and the resolved directory. A junction inside a
// watched tree must never redirect file management to an unrelated directory.
export async function checkDemoLocation(file: string, folders: Folder[]) {
  if (
    typeof file !== 'string' ||
    !path.isAbsolute(file) ||
    path.extname(file).toLowerCase() !== '.dem' ||
    file.slice(path.parse(file).root.length).includes(':')
  )
    throw new Error('Invalid demo path.');
  const source = path.resolve(file);
  const roots = folders.filter((f) => inside(path.resolve(f.path), source, f.includeSubFolders));
  if (!roots.length) throw new Error('Select a demo in a configured folder.');
  const stat = await fs.lstat(source, { bigint: true });
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size === 0n) throw new Error('Invalid demo.');
  const resolved = await fs.realpath(source);
  for (const root of roots) {
    const realRoot = await fs.realpath(root.path);
    if (inside(realRoot, resolved, root.includeSubFolders)) {
      return { source, identity: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('-') };
    }
  }
  throw new Error('Demo is outside the selected folders.');
}

export async function resolvePovDemo(file: string) {
  const { folders } = await getSettings();
  return checkDemoLocation(file, folders);
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function inspectSidecar(file: string) {
  try {
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Unexpected demo companion.');
    return { file, identity: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('-') };
  } catch (error) {
    if (missing(error)) return;
    throw error;
  }
}

export async function inspectLibraryDemo({ filePath, checksum }: LibraryDemo, folders: Folder[]) {
  const { source, identity } = await checkDemoLocation(filePath, folders);
  if (
    typeof checksum !== 'string' ||
    !/^[0-9a-f]{1,16}$/.test(checksum) ||
    (await getDemoChecksumFromDemoPath(source)) !== checksum
  )
    throw new Error('The demo has changed. Refresh the library.');
  const companions = [];
  for (const suffix of ['.info', '.vdm']) {
    const other = await inspectSidecar(source + suffix);
    if (other) companions.push(other);
  }
  return { source, identity, checksum, companions };
}

type InspectedDemo = Awaited<ReturnType<typeof inspectLibraryDemo>>;

// Only remove the exact companions reviewed at confirmation. No wildcard,
// inferred basename, directory or path from a project file can be a target.
export async function removeDemoFiles(target: InspectedDemo, removeSource: boolean, folders: Folder[]) {
  const checked = await inspectLibraryDemo({ filePath: target.source, checksum: target.checksum }, folders);
  if (checked.identity !== target.identity || JSON.stringify(checked.companions) !== JSON.stringify(target.companions))
    throw new Error('File changed after confirmation.');
  for (const { file } of checked.companions) await fs.unlink(file);
  if (removeSource) {
    const current = await checkDemoLocation(checked.source, folders);
    if (current.identity !== target.identity) throw new Error('Demo changed while clearing its data.');
    await fs.unlink(current.source);
  }
}
