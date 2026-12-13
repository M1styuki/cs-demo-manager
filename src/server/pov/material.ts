import path from 'node:path';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import type { Clip } from 'csdm/common/pov';

export const outputRoot = 'D:\\Videos\\CS';
export const hlae = 'D:\\Download\\hlae';
const probe = path.join(hlae, 'ffmpeg', 'bin', 'ffprobe.exe');
const names = ['screen.mp4', 'audio.wav'] as const;

export async function snapshot() {
  await fs.mkdir(outputRoot, { recursive: true });
  if ((await fs.lstat(outputRoot)).isSymbolicLink()) throw new Error('Unexpected output link.');
  return new Set((await fs.readdir(outputRoot)).map((n) => n.toLowerCase()));
}

async function directoryId(folder: string) {
  if (path.dirname(folder).toLowerCase() !== outputRoot.toLowerCase() || !/^take\d{4,}$/i.test(path.basename(folder)))
    throw new Error('Unrecognized take path.');
  const dir = await fs.lstat(folder, { bigint: true });
  if (!dir.isDirectory() || dir.isSymbolicLink() || (await fs.realpath(folder)).toLowerCase() !== folder.toLowerCase())
    throw new Error('Unexpected take link.');
  return [dir.dev, dir.ino, dir.birthtimeNs].join('-');
}

export async function bindTake(clip: Clip, reported: string, previous: Set<string>) {
  const folder = path.resolve(reported);
  if (previous.has(path.basename(folder).toLowerCase())) throw new Error('Refusing an existing take.');
  clip.directoryId = await directoryId(folder);
  clip.take = folder;
}

async function inspect(clip: Clip) {
  const folder = clip.take;
  if (!folder || !clip.directoryId || clip.directoryId !== (await directoryId(folder)))
    throw new Error('Take identity changed.');
  const files = await fs.readdir(folder);
  const result = [];
  for (const name of names) {
    if (!files.includes(name)) continue;
    const file = path.join(folder, name);
    const stat = await fs.lstat(file, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.isSymbolicLink() ||
      (await fs.realpath(file)).toLowerCase() !== file.toLowerCase()
    )
      throw new Error('Unexpected material link.');
    result.push({
      file,
      name,
      identity: [stat.dev, stat.ino, stat.birthtimeNs].join('-'),
      id: [stat.dev, stat.ino, stat.birthtimeNs, stat.mtimeNs, stat.size].join('-'),
      empty: stat.size === 0n,
    });
  }
  return result;
}

// Capture immutable file identities while this particular HLAE connection is active.
export async function rememberFiles(clip: Clip) {
  if (!clip.take || Object.keys(clip.files ?? {}).length === names.length) return false;
  const files = await inspect(clip);
  let changed = false;
  for (const f of files) {
    clip.files ??= {};
    if (!clip.files[f.name]) {
      clip.files[f.name] = f.identity;
      changed = true;
    }
  }
  return changed;
}

async function metadata(file: string) {
  const { stdout } = await promisify(execFile)(
    probe,
    ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,avg_frame_rate,duration', '-of', 'json', file],
    { windowsHide: true, timeout: 30000 },
  );
  const data: { streams: { codec_type: string; codec_name: string; avg_frame_rate: string; duration: string }[] } =
    JSON.parse(stdout);
  if (data.streams.length !== 1) throw new Error('Expected one stream per file.');
  return data.streams[0];
}

// Called only after CS2 and its encoder have exited. Never delete a whole take or follow links.
export async function verifyTake(clip: Clip) {
  const files = await inspect(clip);
  const signature = JSON.stringify(files);
  if (files.some((f) => clip.files?.[f.name] && clip.files[f.name] !== f.identity))
    throw new Error('Material replaced. Original file identity no longer matches.');
  await wait(1200);
  if (signature !== JSON.stringify(await inspect(clip))) throw new Error('Take is still changing.');
  const expected = clip.duration;
  if (!expected || !Number.isFinite(expected)) throw new Error('Missing expected duration.');
  const incomplete = new Set<string>();
  const durations: number[] = [];
  for (const f of files) {
    if (f.empty) {
      incomplete.add(f.file);
      continue;
    }
    try {
      const stream = await metadata(f.file);
      const seconds = Number(stream.duration);
      if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('Cannot verify duration.');
      if (seconds + 0.1 < expected) {
        incomplete.add(f.file);
        continue;
      }
      if (Math.abs(seconds - expected) > 0.1) throw new Error('Unexpected recording length.');
      if (f.name === 'screen.mp4') {
        const [num, den] = stream.avg_frame_rate.split('/').map(Number);
        if (stream.codec_name !== 'hevc' || !den || !num || Math.abs(num / den - 600) > 0.01)
          throw new Error('Expected 600 FPS HEVC.');
      } else if (stream.codec_type !== 'audio') throw new Error('Missing audio stream.');
      durations.push(seconds);
    } catch (error) {
      // A missing MP4 index indicates an unfinished file. Other probe failures are inconclusive.
      if (f.name === 'screen.mp4' && error instanceof Error && /moov atom not found/i.test(error.message))
        incomplete.add(f.file);
      else throw error;
    }
  }
  if (incomplete.size) {
    if (signature !== JSON.stringify(await inspect(clip))) throw new Error('Cannot confirm take ownership.');
    for (const entry of files) {
      if (!incomplete.has(entry.file)) continue;
      if (clip.files?.[entry.name] !== entry.identity)
        throw new Error('Unconfirmed file identity. Material preserved.');
      await fs.unlink(entry.file);
    }
    throw new Error('Incomplete material removed. Check the recording log.');
  }
  if (durations.length !== 2 || Math.abs(durations[0] - durations[1]) > 0.1)
    throw new Error('Check video and audio pairing.');
}
