import { afterEach, expect, it, vi } from 'vite-plus/test';
import { useTimelineView } from './use-timeline-view';

// Keep the rendered state unchanged so the next gesture always arrives
// between the previous frame callback and React's commit.
const commit = vi.hoisted(() => vi.fn());
vi.mock('react', () => ({
  useState: (initial: unknown) => [initial, commit],
  useRef: (current: unknown) => ({ current }),
  useEffect: vi.fn(),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  commit.mockClear();
});

it('coalesces precision scrolling per frame without losing any input between commits', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => frames.delete(handle));
  const view = useTimelineView(
    { checksum: 'test', mapName: 'map', tickCount: 192000, tickrate: 64, players: [], events: [], rounds: [] },
    0,
  );
  const scroll = (step: number) => {
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 4; j++) view.stepBy(step, 0.5);
      expect(frames.size).toBe(1);
      const frame = frames.get(id)!;
      frames.delete(id);
      frame(i * 16);
    }
  };
  scroll(0.125);
  expect(commit).toHaveBeenCalledTimes(12);
  expect(commit).toHaveBeenLastCalledWith(expect.objectContaining({ factor: 4, center: 96000 }));
  scroll(-0.125);
  expect(commit).toHaveBeenCalledTimes(24);
  expect(commit).toHaveBeenLastCalledWith(expect.objectContaining({ factor: 1, center: 96000 }));
  view.stepBy(0.125);
  view.stop();
  expect(frames.size).toBe(0);
});
