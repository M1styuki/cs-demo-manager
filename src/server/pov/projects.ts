import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { getAppFolderPath } from 'csdm/node/filesystem/get-app-folder-path';
import { getSettings } from 'csdm/node/settings/get-settings';
import { getDemoFromFilePath } from 'csdm/node/demo/get-demo-from-file-path';
import { analyzeDemo } from 'csdm/node/demo/analyze-demo';
import { insertMatch } from 'csdm/node/database/matches/insert-match';
import { fetchMatchesByChecksums } from 'csdm/node/database/matches/fetch-matches-by-checksums';
import { fetchPlayersTimelines } from 'csdm/node/database/player-position/fetch-players-timelines';
import { fetchReplayActions } from './replay-actions';
import { Game } from 'csdm/common/types/counter-strike';
import {
  validCut,
  type Clip,
  type ReplayEvent,
  type ReplayRound,
  type Project,
  type RecorderRequest,
  type RecordingSession,
  type Result,
  type Timeline,
} from 'csdm/common/pov';
import { server } from 'csdm/server/server';
import { ServerPushMessageName } from 'csdm/server/messages/server-push-message-name';
import { outputRoot } from './material';
import { capture, recover, isBusy } from './recording';

function folder() {
  return path.join(getAppFolderPath(), 'pov');
}
let current: { source: string; timeline: Timeline; project: Project } | undefined;
let busy = false;
let operation: AbortController | undefined;
export function interruptRecorder() {
  operation?.abort();
}

async function exclusive<T>(work: () => Promise<T>): Promise<Result<T>> {
  if (busy) return { error: 'Another operation is still in progress.' };
  busy = true;
  operation = new AbortController();
  try {
    return { value: await work() };
  } catch (error) {
    logger.error(error);
    return { error: error instanceof Error ? error.message : String(error) };
  } finally {
    busy = false;
    operation = undefined;
  }
}

async function fingerprint(source: string, show = false) {
  const start = await fs.stat(source);
  if (!start.isFile() || start.size === 0) throw new Error('Invalid demo.');
  const hash = createHash('sha256');
  let percent = 0;
  const stream = createReadStream(source);
  for await (const block of stream) {
    hash.update(block);
    const currentPercent = Math.floor((stream.bytesRead / start.size) * 100);
    if (show && currentPercent > percent) {
      percent = currentPercent;
      server.sendPushMessage({
        name: ServerPushMessageName.PovProgress,
        payload: { stage: 'hash', progress: percent },
      });
    }
  }
  const end = await fs.stat(source);
  if (start.size !== end.size || start.mtimeMs !== end.mtimeMs || start.ino !== end.ino)
    throw new Error('File is still changing.');
  return hash.digest('hex');
}

async function readOptional(file: string) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function atomicWrite(name: string, data: string) {
  const file = path.join(folder(), name);
  const temp = file + '.' + randomUUID();
  await fs.writeFile(temp, data, { flag: 'wx', flush: true });
  try {
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function persist(project: Project) {
  project.revision++;
  await atomicWrite(project.key + '.json', JSON.stringify(project));
}

async function loadTimeline(source: string, key: string) {
  const demo = await getDemoFromFilePath(source);
  if (demo.game !== Game.CS2) throw new Error('Please select a CS2 demo.');
  // The upstream DB indexes by a header checksum. Tie the latest import to the actual content as well.
  const marker = demo.checksum + '.sha256';
  const replayKey = 'positions-v1:' + key;
  const cachedKey = await readOptional(path.join(folder(), marker));
  let match = cachedKey === replayKey ? (await fetchMatchesByChecksums([demo.checksum]))[0] : undefined;
  const cached = Boolean(match);
  if (!match) {
    const outputFolderPath = await fs.mkdtemp(path.join(folder(), 'parse-'));
    try {
      server.sendPushMessage({ name: ServerPushMessageName.PovProgress, payload: { stage: 'analyze' } });
      await analyzeDemo({ demoPath: source, outputFolderPath, source: demo.source, analyzePositions: true });
      if ((await fingerprint(source)) !== key) throw new Error('Demo changed while analyzing.');
      server.sendPushMessage({ name: ServerPushMessageName.PovProgress, payload: { stage: 'index' } });
      await atomicWrite(marker, '');
      await insertMatch({ demoPath: source, checksum: demo.checksum, outputFolderPath });
      [match] = await fetchMatchesByChecksums([demo.checksum]);
      if (!match) throw new Error('No match was imported.');
      await atomicWrite(marker, replayKey);
    } finally {
      await fs.rm(outputFolderPath, { recursive: true, force: true });
    }
  }
  server.sendPushMessage({ name: ServerPushMessageName.PovProgress, payload: { stage: 'load' } });
  const { checksum, mapName, tickCount, tickrate } = match;
  const events: ReplayEvent[] = [
    ...match.kills.map((k) => ({
      kind: 'kill' as const,
      tick: k.tick,
      roundNumber: k.roundNumber,
      player: k.killerSteamId,
      name: k.killerName,
      victim: k.victimSteamId,
      victimName: k.victimName,
      headshot: k.isHeadshot,
      side: k.killerSide,
      victimSide: k.victimSide,
      assist: k.assisterName || undefined,
      assistSide: k.assisterSide,
      icon: k.weaponName,
      x: k.victimX,
      y: k.victimY,
      fromX: k.killerX,
      fromY: k.killerY,
    })),
    ...match.bombsPlanted.map((b) => ({
      kind: 'plant' as const,
      tick: b.tick,
      roundNumber: b.roundNumber,
      player: b.planterSteamId,
      name: b.planterName,
      site: b.site,
      x: b.x,
      y: b.y,
    })),
    ...match.bombsExploded.map((b) => ({
      kind: 'explode' as const,
      tick: b.tick,
      roundNumber: b.roundNumber,
      player: b.planterSteamId,
      name: b.planterName,
      site: b.site,
      x: b.x,
      y: b.y,
    })),
    ...match.bombsDefused.map((b) => ({
      kind: 'defuse' as const,
      tick: b.tick,
      roundNumber: b.roundNumber,
      player: b.defuserSteamId,
      name: b.defuserName,
      site: b.site,
      x: b.x,
      y: b.y,
    })),
  ];
  const timeline: Timeline = {
    checksum,
    mapName,
    tickCount,
    tickrate,
    players: match.players.filter((p) => /^[1-9]\d+$/.test(p.steamId)).map(({ steamId, name }) => ({ steamId, name })),
    rounds: match.rounds
      .map(({ number, startTick, endTick, freezetimeEndTick, endOfficiallyTick, winnerSide }) => ({
        number,
        startTick,
        endTick,
        freezetimeEndTick,
        endOfficiallyTick,
        winnerSide,
      }))
      .sort((a, b) => a.startTick - b.startTick),
    events: events.sort((a, b) => a.tick - b.tick),
  };
  if (!timeline.players.length || !(tickCount > 0 && tickrate > 0)) throw new Error('Missing player or tick data.');
  return { timeline, cached };
}

async function recoverProject(project: Project) {
  for (const clip of project.clips) {
    if (!clip.needsInspection && clip.status !== 'recording' && clip.status !== 'checking') continue;
    await recover(clip);
    await persist(project);
  }
}

export function recoverProjects() {
  return exclusive(async () => {
    await fs.mkdir(folder(), { recursive: true });
    for (const name of await fs.readdir(folder())) {
      if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
      const project: Project = JSON.parse(await fs.readFile(path.join(folder(), name), 'utf8'));
      if (
        project.key + '.json' === name &&
        project.clips.some((c) => c.needsInspection || c.status === 'recording' || c.status === 'checking')
      ) {
        if (await isBusy()) return false;
        await recoverProject(project);
      }
    }
    return true;
  });
}

export function openProject(filePath: string) {
  return exclusive<RecordingSession>(async () => {
    const source = path.resolve(filePath);
    const settings = await getSettings();
    const parent = path.dirname(source).toLowerCase();
    const allowed = settings.folders.some((f) => {
      const base = path.resolve(f.path).toLowerCase();
      return parent === base || (f.includeSubFolders && parent.startsWith(base + path.sep));
    });
    if (!allowed || path.extname(source).toLowerCase() !== '.dem' || (await fs.lstat(source)).isSymbolicLink())
      throw new Error('Select a local demo from a configured folder.');
    await fs.mkdir(folder(), { recursive: true });
    const key = await fingerprint(source, true);
    const { timeline, cached } = await loadTimeline(source, key);
    const saved = await readOptional(path.join(folder(), key + '.json'));
    const project: Project = saved
      ? JSON.parse(saved)
      : { key, player: timeline.players[0].steamId, clips: [], revision: 0 };
    if (project.key !== key) throw new Error('Invalid saved project.');
    if (project.clips.some((c) => c.needsInspection || c.status === 'recording' || c.status === 'checking')) {
      if (await isBusy()) throw new Error('A previous recording may still be running.');
      await recoverProject(project);
    }
    current = { source, timeline, project };
    return { project, timeline, cached, outputRoot };
  });
}

export function changeProject({ key, revision, change }: RecorderRequest) {
  return exclusive<Project>(async () => {
    if (!current || current.project.key !== key || current.project.revision !== revision)
      throw new Error('Reload this demo to get its latest state.');
    const { timeline, source } = current;
    const project = structuredClone(current.project);
    const id = 'id' in change ? change.id : undefined;
    const item = project.clips.find((clip) => clip.id === id);
    if (change.op === 'player') {
      if (!timeline.players.some((p) => p.steamId === change.player)) throw new Error('Unknown player.');
      project.player = change.player;
    } else if (change.op === 'save') {
      if (!validCut(change.cut, timeline)) throw new Error('Invalid clip.');
      const { start, end, player } = change.cut;
      if (id === undefined) project.clips.push({ id: randomUUID(), start, end, player, status: 'pending' });
      else if (item?.status === 'pending') Object.assign(item, { start, end, player });
      else throw new Error('Only pending clips can be edited.');
    } else {
      if (!item || item.status === 'done') throw new Error('Select an unfinished clip.');
      if (item.needsInspection) throw new Error('Wait for the encoder to close, then reopen this demo.');
      if (change.op === 'remove') project.clips = project.clips.filter((c) => c.id !== id);
      else if (change.op === 'retry' && item.status === 'interrupted') {
        item.status = 'pending';
        delete item.error;
        delete item.attempt;
        delete item.take;
      } else if (
        change.op === 'record' &&
        item.status === 'pending' &&
        project.clips.find((c) => c.status !== 'done') === item
      ) {
        if (!validCut(item, timeline) || (await fingerprint(source)) !== key)
          throw new Error('Demo changed. Reopen before recording.');
        const clip: Clip = item;
        clip.attempt = randomUUID();
        clip.status = 'recording';
        await persist(project);
        try {
          if (!operation) throw new Error('Recorder disconnected.');
          await capture(source, timeline, clip, () => persist(project), operation.signal);
          clip.status = 'done';
        } catch (error) {
          clip.status = 'interrupted';
          clip.error = error instanceof Error ? error.message : String(error);
          logger.error('POV capture interrupted', clip.attempt, clip.error);
        }
      } else throw new Error('Resolve the interrupted clip first.');
    }
    await persist(project);
    current.project = project;
    return project;
  });
}

export async function replayRound({
  checksum,
  roundNumber,
}: {
  checksum: string;
  roundNumber: number;
}): Promise<Result<ReplayRound>> {
  const info = current?.timeline;
  if (!info || checksum !== info.checksum || !info.rounds.some((round) => round.number === roundNumber))
    return { error: 'Unknown round.' };
  try {
    const [tracks, actions] = await Promise.all([
      fetchPlayersTimelines(checksum, roundNumber, info.tickrate),
      fetchReplayActions(checksum, roundNumber).catch((error) => {
        logger.error(error);
        return undefined;
      }),
    ]);
    return { value: { tracks, actions } };
  } catch (error) {
    logger.error(error);
    return { error: 'Round positions unavailable.' };
  }
}
