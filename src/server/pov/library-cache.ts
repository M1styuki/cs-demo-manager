import fs from 'node:fs/promises';
import path from 'node:path';

type Target = { checksum: string; key: string };
type CachePlan = { files: string[]; folders: string[]; checksums: string[]; incomplete: boolean };
const id = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const temp = new RegExp('\\.' + id + '$');
const script = new RegExp('^' + id + '\\.js$');
const marker = /^([a-f0-9]{1,16})\.sha256$/;
const project = /^([a-f0-9]{64})\.json$/;

// Only project hashes, import markers and our own interrupted working files
// belong to the recorder. Never follow a path from a saved clip or a symlink.
export async function planCacheRemoval(folder: string, target?: Target) {
  const plan: CachePlan = { files: [], folders: [], checksums: [], incomplete: false };
  const root = await fs.lstat(folder);
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error('Invalid cache folder.');
  const entries = await fs.readdir(folder, { withFileTypes: true });
  for (const entry of entries) {
    const file = path.join(folder, entry.name);
    if (!target && entry.isDirectory() && /^parse-[A-Za-z0-9]{6}$/.test(entry.name)) {
      // A crashed import can leave CSV files. A foreign file is never removed.
      const parts = await fs.readdir(file, { withFileTypes: true });
      for (const part of parts) {
        if (part.isFile() && part.name.endsWith('.csv')) plan.files.push(path.join(file, part.name));
        else plan.incomplete = true;
      }
      plan.folders.push(file);
      continue;
    }
    const name = entry.name.replace(temp, '');
    const savedKey = project.exec(name)?.[1];
    const checksum = marker.exec(name)?.[1];
    if (target ? savedKey !== target.key && checksum !== target.checksum : !savedKey && !checksum && !script.test(name))
      continue;
    if (!entry.isFile()) {
      plan.incomplete = true;
      continue;
    }
    if (checksum && entry.name === name) {
      if (target) {
        const owner = (await fs.readFile(file, 'utf8')).trim();
        // The header-based checksum is shared by some distinct demo files.
        // Older versions wrote a plain content digest, newer ones a version prefix.
        if (owner && owner !== target.key && owner !== 'positions-v1:' + target.key) continue;
      }
      plan.checksums.push(checksum);
    }
    plan.files.push(file);
  }
  return plan;
}

export async function removeCacheFiles(plan: CachePlan) {
  let incomplete = plan.incomplete;
  for (const file of plan.files) {
    try {
      await fs.unlink(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.error(error);
        incomplete = true;
      }
    }
  }
  for (const folder of plan.folders) {
    try {
      await fs.rmdir(folder);
    } catch (error) {
      logger.error(error);
      incomplete = true;
    }
  }
  return incomplete;
}

// Older builds included the original file path in the analyzer launch line.
// The application log is append-only and shared with the window process.
// Replace only the path bytes, keeping offsets and every other record intact.
export async function clearAnalyzerPaths(log: string, source?: string) {
  const stat = await fs.lstat(log).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
  if (!stat) return;
  if (!stat.isFile() || stat.nlink !== 1 || (await fs.lstat(path.dirname(log))).isSymbolicLink())
    throw new Error('Unexpected application log.');
  const file = await fs.open(log, 'r+');
  try {
    const live = await file.stat();
    if (live.dev !== stat.dev || live.ino !== stat.ino || live.nlink !== 1) throw new Error('Application log changed.');
    const data = await file.readFile();
    const launch = ' | server | starting demo analyzer with command ';
    const argument = ' -demo-path="';
    for (let pos = 0; pos < data.length;) {
      const entry = data.indexOf(launch, pos);
      if (entry < 0) break;
      const newline = data.indexOf(10, entry);
      pos = newline < 0 ? data.length : newline + 1;
      const line = data.subarray(entry, pos);
      const option = line.indexOf(argument);
      if (option < 0) continue;
      const start = option + argument.length;
      const end = line.indexOf(34, start);
      if (end < 0) continue;
      const recorded = line.subarray(start, end);
      const name = recorded.toString('utf8');
      if (!path.isAbsolute(name) || path.extname(name).toLowerCase() !== '.dem') continue;
      if (source && path.relative(source, name) !== '') continue;
      // Rotation or truncation between reading and writing must not corrupt a new line.
      const verify = Buffer.alloc(recorded.length);
      await file.read(verify, 0, verify.length, entry + start);
      if (!verify.equals(recorded)) throw new Error('Analyzer entry changed during cleanup.');
      const blank = Buffer.alloc(recorded.length, 32);
      const result = await file.write(blank, 0, blank.length, entry + start);
      if (result.bytesWritten !== blank.length) throw new Error('Incomplete path cleanup.');
    }
  } finally {
    await file.close();
  }
}
