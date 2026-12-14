import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { getAppFolderPath } from 'csdm/node/filesystem/get-app-folder-path';
import { getSettings } from 'csdm/node/settings/get-settings';
import { inspectLibraryDemo, removeDemoFiles, resolvePovDemo } from 'csdm/node/demo/resolve-pov-demo';
import { clearPovCache } from 'csdm/node/database/matches/clear-pov-cache';
import { clearAnalyzerPaths, planCacheRemoval, removeCacheFiles } from './library-cache';
import { getDemoFromFilePath } from 'csdm/node/demo/get-demo-from-file-path';
import { analyzeDemo } from 'csdm/node/demo/analyze-demo';
import { insertMatch } from 'csdm/node/database/matches/insert-match';
import { fetchMatchesByChecksums } from 'csdm/node/database/matches/fetch-matches-by-checksums';
import { fetchPlayersTimelines } from 'csdm/node/database/player-position/fetch-players-timelines';
import { fetchReplayUtility } from './replay-actions';
import { indexRounds } from './round-data';
import { Game } from 'csdm/common/types/counter-strike';
import {
  validCut,
  type Clip,
  type LibraryRequest,
  type LibraryResult,
  type LibraryPreview,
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
let current: { source: string; timeline: Timeline; project: Project; data: ReturnType<typeof indexRounds> } | undefined;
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
      await analyzeDemo({
        demoPath: source,
        outputFolderPath,
        source: demo.source,
        analyzePositions: true,
        omitCommandFromLog: true,
      });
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
      assister: k.assisterSteamId,
      flashAssist: k.isAssistedFlash || undefined,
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
  const data = indexRounds(match);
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
        playerSides: data.get(number)?.playerSides,
      }))
      .sort((a, b) => a.startTick - b.startTick),
    events: events.sort((a, b) => a.tick - b.tick),
  };
  if (!timeline.players.length || !(tickCount > 0 && tickrate > 0)) throw new Error('Missing player or tick data.');
  return { timeline, cached, data };
}

function pendingRecording(clip: Clip) {
  return clip.needsInspection || clip.status === 'recording' || clip.status === 'checking';
}

async function ensureInactive(files: string[]) {
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const contents = await readOptional(file);
    if (!contents) continue;
    let saved: Partial<Project>;
    try {
      saved = JSON.parse(contents);
    } catch {
      // A corrupt saved project must still be removable.
      continue;
    }
    if (Array.isArray(saved?.clips) && saved.clips.some((c) => c && pendingRecording(c)) && (await isBusy())) {
      throw new Error('A previous recording may still be running.');
    }
  }
}

async function recoverProject(project: Project) {
  for (const clip of project.clips) {
    if (!pendingRecording(clip)) continue;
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
      if (project.key + '.json' === name && project.clips.some(pendingRecording)) {
        if (await isBusy()) return false;
        await recoverProject(project);
      }
    }
    return true;
  });
}

export function openProject(filePath: string) {
  return exclusive<RecordingSession>(async () => {
    review = undefined;
    const { source } = await resolvePovDemo(filePath);
    await fs.mkdir(folder(), { recursive: true });
    const key = await fingerprint(source, true);
    const { timeline, cached, data } = await loadTimeline(source, key);
    const saved = await readOptional(path.join(folder(), key + '.json'));
    const project: Project = saved
      ? JSON.parse(saved)
      : { key, player: timeline.players[0].steamId, clips: [], revision: 0 };
    if (project.key !== key) throw new Error('Invalid saved project.');
    if (project.clips.some(pendingRecording)) {
      if (await isBusy()) throw new Error('A previous recording may still be running.');
      await recoverProject(project);
    }
    current = { source, timeline, project, data };
    return { project, timeline, cached, outputRoot };
  });
}

type Review = {
  ticket: string;
  request: LibraryRequest;
  targets: Awaited<ReturnType<typeof inspectLibraryDemo>>[];
  expires: number;
};
let review: Review | undefined;

export function previewLibrary(request: LibraryRequest) {
  return exclusive<LibraryPreview>(async () => {
    review = undefined;
    if (request.op !== 'clear-all' && request.op !== 'clear' && request.op !== 'delete')
      throw new Error('Unknown library request.');
    const { folders } = await getSettings();
    const rows = request.op === 'clear-all' ? request.demos : [request.demo];
    const targets: Review['targets'] = [];
    const seen = new Set<string>();
    let sidecars = 0;
    for (const row of rows) {
      const target = await inspectLibraryDemo(row, folders);
      const key = process.platform === 'win32' ? target.source.toLowerCase() : target.source;
      if (seen.has(key)) continue;
      seen.add(key);
      sidecars += target.companions.length;
      targets.push(target);
    }
    const ticket = randomUUID();
    review = { ticket, request, targets, expires: Date.now() + 300000 };
    return { ticket, sidecars, demos: targets.length };
  });
}

// A confirmation is single-use. Recheck every path and file identity under
// the same lock as parsing, saving and recording before changing any data.
export function manageLibrary(ticket: string) {
  return exclusive<LibraryResult>(async () => {
    const checked = review;
    review = undefined;
    if (!checked || checked.ticket !== ticket || checked.expires < Date.now())
      throw new Error('Review the files again.');
    const { request, targets } = checked;
    const { folders } = await getSettings();
    for (const row of targets) {
      const live = await inspectLibraryDemo({ filePath: row.source, checksum: row.checksum }, folders);
      if (JSON.stringify(live) !== JSON.stringify(row)) throw new Error('File changed after review.');
    }
    const target =
      request.op === 'clear-all'
        ? undefined
        : {
            checksum: targets[0].checksum,
            key: await fingerprint(targets[0].source, true),
          };
    await fs.mkdir(folder(), { recursive: true });
    const plan = await planCacheRemoval(folder(), target);
    await ensureInactive(plan.files);
    if (target) {
      // Hashing a large demo can take a while. Check the identity again before deleting any metadata.
      const live = await inspectLibraryDemo({ filePath: targets[0].source, checksum: target.checksum }, folders);
      if (JSON.stringify(live) !== JSON.stringify(targets[0])) throw new Error('File changed while hashing.');
    }
    await clearPovCache(
      plan.checksums,
      targets.map((t) => t.checksum),
    );
    const closed =
      !!current &&
      (!target ||
        current.project.key === target.key ||
        current.source === targets[0].source ||
        plan.checksums.includes(current.timeline.checksum));
    if (closed) current = undefined;
    let incomplete = await removeCacheFiles(plan);
    try {
      await clearAnalyzerPaths(logger.getLogFilePath(), target ? targets[0].source : undefined);
    } catch {
      logger.warn('Could not remove old recorder paths from the application log.');
      incomplete = true;
    }
    // Keep the source until all other data is gone, so a failed deletion
    // remains visible and can be retried without losing the original demo.
    if (!incomplete) {
      for (const row of targets) {
        if (!row.companions.length && request.op !== 'delete') continue;
        try {
          await removeDemoFiles(row, request.op === 'delete', folders);
        } catch (error) {
          logger.error(error);
          incomplete = true;
        }
      }
    }
    return { closed, incomplete };
  });
}

export function changeProject({ key, revision, change }: RecorderRequest) {
  return exclusive<Project>(async () => {
    review = undefined;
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
    const round = current?.data.get(roundNumber);
    const [tracks, utility] = await Promise.all([
      fetchPlayersTimelines(checksum, roundNumber, info.tickrate),
      fetchReplayUtility(checksum, roundNumber).catch((error) => {
        logger.error(error);
        return { flights: [], fires: [], activations: [] };
      }),
    ]);
    const actions = { ...utility, scores: round?.scores, shots: round?.shots ?? [], damage: round?.damage ?? [] };
    return { value: { tracks, actions } };
  } catch (error) {
    logger.error(error);
    return { error: 'Round positions unavailable.' };
  }
}
