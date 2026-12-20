// Execute only the embedded script against a simulated HLAE object. There is
// no filesystem, native integration, network or game in the script context.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
const script = readFileSync(new URL('../assets/hlae.js', import.meta.url), 'utf8');
const job = { address: 'local', source: 'd:/test 录像.dem', player: '123', rate: 64, settings: ['a1', 'mirv_weather 1'], start: 984, end: 1232 };

async function open(options = {}) {
  const messages = [], commands = [];
  const handlers = {};
  const events = Object.fromEntries(['recordStart', 'recordEnd', 'clientFrameStageNotify'].map(key =>
    [key, { on(_name, cb) { handlers[key] = cb; } }]));
  let tick = 0, disconnect;
  const local = { getPlayerPawnHandle: () => 100 };
  const entities = { 100: {getObserverMode: () => options.mode ?? 2, getObserverTargetHandle: () => 200},
    200: {getPlayerControllerHandle: () => 4},
    4: { isPlayerController: () => true, getSteamId: () => options.wrongPlayer ? '456' : job.player } };
  const mirv = {
    events, isHandleValid: Boolean, getEntityFromIndex: n => entities[n],
    getHandleEntryIndex: n => n, getEntityFromSplitScreenPlayer: () => local,
    isPlayingDemo: () => true, getDemoTick: () => tick,
    getDemoFilePath: () => 'test 录像.dem',
    resolveGamePath: () => options.wrongSource ? 'D:/other.dem' : 'D:\\TEST 录像.DEM',
    exec(command) {
      commands.push(command);
      if (command === 'mirv_streams record start' && !options.noAck) handlers.recordStart({ takeFolder: 'test/take0000' });
      if (command === 'mirv_streams record end') handlers.recordEnd();
    },
    async connect_async(addr) {
      assert.equal(addr, job.address);
      return { out: {send: async m => { messages.push(JSON.parse(m)); }}, in: {next: () => new Promise(resolve => { disconnect = resolve; })} };
    }
  };
  runInNewContext('"use strict";\n{\nconst job = ' + JSON.stringify(job) + ';\n' + script, {mirv}, { timeout: 1000 });
  await flush();
  return {commands, messages, async frame(...ticks) {
    for (tick of ticks) { handlers.clientFrameStageNotify({isBefore:false}); await flush(); }
  }, async disconnect() {disconnect();await flush()}};
}
test('POV, four-second pre-roll, focus and exact bounds', async () => {
  const c = await open();
  await c.frame(1,728,984,984,985,1231,1232);
  assert.deepEqual(c.messages[0], {type:'ready',data:job.player});
  assert.deepEqual(c.commands, ['a1','mirv_weather 1','demo_gototick 728','demo_resume','mirv_pov 1','mirv_deathmsg filter clear','focus_on','mirv_streams record start','mirv_streams record end','quit']);
  assert.deepEqual(c.messages.filter(m => ['take','end'].includes(m.type)), [{type:'take',data:'test/take0000'},{type:'end',data:1232}]);
});
for (const [name,options,at,reason] of [
  ['different demo',{wrongSource:true},[1],'Demo path mismatch'],
  ['non-POV camera',{mode:1},[1,728,984],'First-person POV not confirmed'],
  ['wrong observer target',{wrongPlayer:true},[1,728,984],'First-person POV not confirmed'],
  ['skipped start',{},[1,728,985],'Start tick missed'],
  ['no recording acknowledgment',{noAck:true},[1,728,984,1232],'No recording acknowledgement']
]) {
  test(name,async () => {
    const c=await open(options);
    await c.frame(...at);
    assert.equal(c.messages.at(-1).type,'failure');
    assert.equal(c.messages.at(-1).data,reason);
    assert.equal(c.commands.at(-1),'quit');
    assert.ok(!c.messages.some(m=>m.type==='end'));
  });
}
test('losing the controller ends the attempt', async()=>{
  const c=await open();
  await c.frame(1,728,984);
  await c.disconnect();
  assert.deepEqual(c.commands.slice(-2),['mirv_streams record end','quit']);
  assert.equal(c.messages.at(-1).type,'failure');
});
