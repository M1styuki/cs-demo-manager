import type { Clip } from 'csdm/common/pov';

// Keep the program independent of the bundler's variable renaming. Only JSON data varies per attempt.
export function hlaeScript(address: string, clip: Clip, source: string, rate: number, settings: string[]) {
  const job = {
    address,
    source: source.replaceAll('\\', '/').toLowerCase(),
    start: clip.start,
    end: clip.end,
    player: clip.player,
    rate,
    settings,
  };
  return (
    '"use strict";\n{\nconst job = ' +
    JSON.stringify(job) +
    ';\n' +
    String.raw`
const id = 'csdm-pov';
let phase = 'connecting';
let sending = Promise.resolve();
let lastTick = -1;
let attemptTick = -100;
let focused = false;
let heartbeat = -1;
function entity(handle) {
  return mirv.isHandleValid(handle) ? mirv.getEntityFromIndex(mirv.getHandleEntryIndex(handle)) : null;
}
function observed() {
  const local = mirv.getEntityFromSplitScreenPlayer(0);
  const pawn = local && entity(local.getPlayerPawnHandle());
  if (!pawn || pawn.getObserverMode() !== 2) return false;
  const target = entity(pawn.getObserverTargetHandle());
  const controller = target && entity(target.getPlayerControllerHandle());
  return controller && String(controller.getSteamId()) === job.player;
}
function selectTarget() {
  for (let slot = 1; slot <= 64; slot++) {
    const player = mirv.getEntityFromIndex(slot);
    if (player && player.isPlayerController() && String(player.getSteamId()) === job.player) {
      mirv.exec('spec_mode 1');
      mirv.exec('spec_player '+slot);
      return;
    }
  }
}
mirv.connect_async(job.address).then(socket => {
  function send(type, data) {
    sending = sending.then(() => socket.out.send(JSON.stringify({type, data})));
    return sending;
  }
  function stop(reason) {
    if (phase === 'closed') return;
    const active = phase === 'recording' || phase === 'starting';
    phase = 'closed';
    if (active) mirv.exec('mirv_streams record end');
    send('failure',String(reason)).finally(()=>mirv.exec('quit'));
  }
  socket.in.next().then(()=>stop('Controller disconnected'),()=>stop('Controller disconnected'));
  mirv.events.recordStart.on(id, e => {
    if(phase !== 'starting') return stop('Unexpected recording start');
    phase = 'recording';
    send('take',e.takeFolder);
  });
  mirv.events.recordEnd.on(id, () => {
    if (phase !== 'ending') return stop('Recording stopped early');
    phase = 'closed';
    send('end',lastTick).finally(()=>mirv.exec('quit'));
  });
  phase = 'loading';
  mirv.events.clientFrameStageNotify.on(id, e => {
    if (e.isBefore || phase === 'closed') return;
    try {
      if (!mirv.isPlayingDemo()) {
        if (phase !== 'loading') stop('Playback ended');
        return;
      }
      const tick = mirv.getDemoTick();
      if (!Number.isInteger(tick) || tick < 0 || tick === lastTick) return;
      lastTick = tick;
      if (Math.abs(tick-heartbeat)>=job.rate || (phase==='recording' && tick===job.start+1)) {heartbeat=tick;send('progress',tick);}
      if (phase === 'loading') {
        const demo = mirv.getDemoFilePath();
        if (!demo) return;
        const resolved = mirv.resolveGamePath(demo).replace(/\\/g,'/').toLowerCase();
        if (resolved !== job.source && demo.replace(/\\/g,'/').toLowerCase() !== job.source) return stop('Demo path mismatch');
        for (const command of job.settings) mirv.exec(command);
        phase = 'seeking';
        const seek = Math.max(0, job.start - Math.round(job.rate*4));
        if (seek > tick || tick >= job.start) mirv.exec('demo_gototick '+seek);
        mirv.exec('demo_resume');
        return;
      }
      if (phase === 'seeking') {
        if (tick < job.start-job.rate*5) return;
        if (tick > job.start) return stop('Start tick missed');
        if (!observed()) {
          focused = false;
          if (tick === job.start) return stop('First-person POV not confirmed');
          if (tick-attemptTick >= 8) { selectTarget(); attemptTick = tick; }
          return;
        }
        if (!focused) {
          mirv.exec('mirv_pov 1');
          mirv.exec('mirv_deathmsg filter clear');
          mirv.exec('focus_on');
          focused = true;
        }
        if (tick === job.start) {
          phase = 'starting';
          mirv.exec('mirv_streams record start');
        }
      } else if (phase === 'recording' && tick >= job.end) {
        phase = 'ending';
        mirv.exec('mirv_streams record end');
      } else if (phase === 'starting' && tick >= job.end) {
        stop('No recording acknowledgement');
      }
    } catch (error) { stop(error); }
  });
  send('ready',job.player);
}).catch(()=>mirv.exec('quit'));
}
`
  );
}
