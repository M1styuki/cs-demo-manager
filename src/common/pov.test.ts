import { describe, expect, it } from 'vite-plus/test';
import { formatTime, parseTime, validCut, type Timeline } from './pov';

const timeline: Timeline = {
  checksum: 'demo',
  tickCount: 6400,
  tickrate: 64,
  mapName: 'de_dust2',
  players: [{ steamId: '76561198000000001', name: 'Player' }],
  rounds: [],
  events: [],
};

describe('POV clip boundaries', () => {
  it('round-trips tick positions through the editor, including minute boundaries', () => {
    for (const rate of [64, 128]) {
      for (const tick of [0, 1, rate - 1, rate * 60 - 1, rate * 60, rate * 3600 + 1]) {
        expect(parseTime(formatTime(tick, rate), rate)).toBe(tick);
      }
    }
    expect(parseTime('01:02.500', 64)).toBe(4000);
    for (const input of ['', '-1', '00:60', '1:02.1234', '1:x']) expect(parseTime(input, 64)).toBeNaN();
  });

  it('only accepts ordered whole ticks inside the demo for a known player', () => {
    const cut = { start: 0, end: timeline.tickCount, player: timeline.players[0].steamId };
    expect(validCut(cut, timeline)).toBe(true);
    for (const change of [
      { start: -1 },
      { start: 0.5 },
      { end: 0 },
      { start: 4, end: 3 },
      { end: 6401 },
      { player: '0' },
    ]) {
      expect(validCut({ ...cut, ...change }, timeline)).toBe(false);
    }
  });
});
