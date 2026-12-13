import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocketServer } from 'ws';
import type { Clip, Timeline } from 'csdm/common/pov';
import { Game } from 'csdm/common/types/counter-strike';
import { getCounterStrikeExecutablePath } from 'csdm/node/counter-strike/get-counter-strike-executable-path';
import { getAppFolderPath } from 'csdm/node/filesystem/get-app-folder-path';
import { server as daemon } from 'csdm/server/server';
import { ServerPushMessageName } from 'csdm/server/messages/server-push-message-name';
import { hlaeScript } from './hlae-script';
import { bindTake, hlae, outputRoot, snapshot, verifyTake, rememberFiles } from './material';

export async function isBusy() {
  const { stdout } = await promisify(execFile)('tasklist.exe', ['/FO', 'CSV', '/NH'], { windowsHide: true });
  return /^"(?:cs2|ffmpeg)\.exe"/im.test(stdout);
}

async function readConfig(game: string) {
  const cfg = path.resolve(path.dirname(game), '../../csgo/cfg');
  const demo = await fs.readFile(path.join(cfg, 'demo.cfg'), 'utf8');
  const encoder = await fs.readFile(path.join(cfg, 'ffmpeg.cfg'), 'utf8');
  const commands = demo
    .split(/\r?\n/)
    .map((line) => line.split('//')[0].trim().replace(/;$/, '').trim())
    .filter(
      (line) =>
        (line && !/^(?:bind\w*|unbind\w*|alias|exec|mirv_streams record (?:start|end|name|fps))\b/i.test(line)) ||
        /^alias (?:mute|focus_on)\s/.test(line) ||
        /^exec ffmpeg$/i.test(line),
    );
  if (
    !commands.includes('exec ffmpeg') ||
    !commands.some((line) => /^alias focus_on\s/.test(line) && line.includes('!xTrace')) ||
    !/^mirv_streams settings add ffmpeg a1\s+.*hevc_amf.*-qp 12\s+.*\.mp4/im.test(encoder)
  )
    throw new Error('Missing focus_on, ffmpeg or a1 configuration.');
  return [
    ...commands,
    'a1',
    'mirv_weather 1',
    'mirv_weather lightning both',
    'mirv_weather rainsound 1.0',
    'mirv_weather thunder 1.0',
    'mirv_streams record name "' + outputRoot + '"',
    'mirv_streams record fps 600',
    'mirv_streams record screen enabled 1',
    'mirv_streams record startMovieWav 1',
    'demo_timescale 1',
  ];
}

async function run(source: string, timeline: Timeline, clip: Clip, persist: () => Promise<void>, signal: AbortSignal) {
  if (process.platform !== 'win32' || (await isBusy()))
    throw new Error('Close CS2 and wait for active encoders before starting.');
  const game = await getCounterStrikeExecutablePath(Game.CS2);
  const exe = path.join(hlae, 'HLAE.exe');
  const dll = path.join(hlae, 'x64', 'AfxHookSource2.dll');
  await Promise.all(
    [exe, dll, ...['ffmpeg.exe', 'ffprobe.exe'].map((n) => path.join(hlae, 'ffmpeg', 'bin', n))].map((file) =>
      fs.access(file),
    ),
  );
  const settings = await readConfig(game);
  const before = await snapshot();
  const script = path.join(getAppFolderPath(), 'pov', randomUUID() + '.js');
  if ([source, script].some((s) => /[";\r\n]/.test(s))) throw new Error('Invalid demo or script path.');
  const token = '/' + randomUUID();
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: token, maxPayload: 4096 });
  let events = Promise.resolve();
  let connected = false;
  try {
    await once(server, 'listening');
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Missing local socket.');
    const address = 'ws://127.0.0.1:' + addr.port + token;
    await fs.writeFile(script, hlaeScript(address, clip, source, timeline.tickrate, settings), { flag: 'wx' });
    await new Promise<void>((resolve, reject) => {
      let ready = false;
      let ended = false;
      const timeout = setTimeout(() => reject(new Error('No recording response from HLAE.')), 120000);
      const fail = (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      };
      signal.addEventListener('abort', () => fail(new Error('Recorder window disconnected.')), { once: true });
      if (signal.aborted) {
        fail(new Error('Recorder window disconnected.'));
        return;
      }
      server.once('error', fail);
      server.on('connection', (socket) => {
        if (connected) {
          socket.terminate();
          return;
        }
        connected = true;
        socket.once('error', fail);
        socket.once('close', () => {
          void events.then(() => {
            if (!ended) fail(new Error('Recording interrupted.'));
          });
        });
        socket.on('message', (raw) => {
          events = events
            .then(async () => {
              if (!Buffer.isBuffer(raw)) throw new Error('Invalid recording event.');
              const { type, data } = JSON.parse(raw.toString('utf8'));
              if (type === 'ready' && !ready && data === clip.player) {
                ready = true;
                timeout.refresh();
                return;
              }
              if (type === 'progress' && ready && Number.isSafeInteger(data)) {
                timeout.refresh();
                if (await rememberFiles(clip)) await persist();
                if (clip.take)
                  daemon.sendPushMessage({
                    name: ServerPushMessageName.PovProgress,
                    payload: {
                      stage: 'record',
                      progress: Math.min(100, Math.max(0, ((data - clip.start) / (clip.end - clip.start)) * 100)),
                    },
                  });
                return;
              }
              if (type === 'take' && ready && !clip.take && typeof data === 'string') {
                timeout.refresh();
                await bindTake(clip, data, before);
                await rememberFiles(clip);
                await persist();
                return;
              }
              if (type === 'end' && clip.take && Number.isInteger(data) && data >= clip.end && data <= clip.end + 1) {
                clearTimeout(timeout);
                ended = true;
                await rememberFiles(clip);
                clip.status = 'checking';
                daemon.sendPushMessage({ name: ServerPushMessageName.PovProgress, payload: { stage: 'check' } });
                await persist();
                resolve();
                return;
              }
              fail(new Error(type === 'failure' ? String(data) : 'Unexpected HLAE event.'));
            })
            .catch(fail);
        });
      });
      // No shell, no CSDM server plugin installation, no writes to HLAE's ffmpeg.ini.
      const args = [
        '-noGui',
        '-autoStart',
        '-noConfig',
        '-afxDisableSteamStorage',
        '-customLoader',
        '-hookDllPath',
        dll,
        '-programPath',
        game,
        '-cmdLine',
        '-insecure -novid +mirv_script_load "' + script + '" +playdemo "' + source + '"',
      ];
      const child = spawn(exe, args, { cwd: hlae, windowsHide: true, stdio: 'ignore' });
      child.once('error', fail);
      child.once('exit', (code) => {
        if (code !== 0) fail(new Error('HLAE exit: ' + String(code)));
      });
    });
  } finally {
    for (const socket of server.clients) socket.terminate();
    server.close();
    await events;
    await fs.rm(script, { force: true });
    if (connected) {
      for (let tries = 0; tries < 60 && (await isBusy()); tries++) await wait(500);
    }
  }
}

export async function recover(clip: Clip) {
  delete clip.needsInspection;
  try {
    await verifyTake(clip);
    clip.status = 'done';
    delete clip.error;
  } catch (error) {
    clip.status = 'interrupted';
    clip.error = error instanceof Error ? error.message : String(error);
  }
}

export async function capture(
  source: string,
  timeline: Timeline,
  clip: Clip,
  persist: () => Promise<void>,
  signal: AbortSignal,
) {
  clip.duration = (clip.end - clip.start) / timeline.tickrate;
  delete clip.directoryId;
  delete clip.files;
  try {
    await run(source, timeline, clip, persist, signal);
  } catch (error) {
    if (clip.take) {
      if (await isBusy()) clip.needsInspection = true;
      else await recover(clip);
    }
    throw error;
  }
  if (await isBusy()) {
    clip.needsInspection = true;
    throw new Error('Encoder still running. Material preserved.');
  }
  await verifyTake(clip);
}
