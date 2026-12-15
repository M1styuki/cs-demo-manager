import type { TeamNumber, WeaponName } from './types/counter-strike';
import type { PlayerTimeline } from './types/player-timeline';
import type { InfernoTimeline } from './types/inferno-timeline';
import type { TimelinePosition } from './types/timeline-position';
import type { Match } from './types/match';

export const POV_APP_NAME = 'TAKE';

export type Utility = 'smoke' | 'flash' | 'frag' | 'fire' | 'decoy';
type Flight = { id: string; kind: Utility; positions: TimelinePosition[] };
export type Activation = TimelinePosition & { id: string; kind: Utility };
export type ReplayShot = {
  tick: number;
  player: string;
  origin?: { x: number; y: number; z: number; yaw: number };
  victims?: string[];
};
export type ReplayDamage = { tick: number; victim: string; before: number; after: number };
export type ReplayScore = { tick: number; kills: number; deaths: number; adr: number };
export type ReplayActions = {
  scores?: Record<string, ReplayScore[]>;
  shots: ReplayShot[];
  damage?: ReplayDamage[];
  flights: Flight[];
  activations: Activation[];
  fires: Pick<InfernoTimeline, 'z' | 'convexHulls'>[];
};
export type ReplayRound = { tracks: PlayerTimeline[]; actions?: ReplayActions };

export type ReplayEvent = {
  tick: number;
  roundNumber: number;
  kind: 'kill' | 'plant' | 'defuse' | 'explode';
  player: string;
  name: string;
  victim?: string;
  victimName?: string;
  headshot?: boolean;
  side?: TeamNumber;
  victimSide?: TeamNumber;
  assist?: string;
  assister?: string;
  flashAssist?: boolean;
  assistSide?: TeamNumber;
  icon?: WeaponName;
  site?: string;
  x: number;
  y: number;
  fromX?: number;
  fromY?: number;
};

export type Timeline = Pick<Match, 'checksum' | 'mapName' | 'tickCount' | 'tickrate'> & {
  players: Pick<Match['players'][number], 'steamId' | 'name'>[];
  rounds: (Pick<
    Match['rounds'][number],
    'number' | 'startTick' | 'endTick' | 'freezetimeEndTick' | 'endOfficiallyTick' | 'winnerSide'
  > & { playerSides?: Record<string, TeamNumber> })[];
  events: ReplayEvent[];
};

export type Cut = { start: number; end: number; player: string };
export type Clip = Cut & {
  id: string;
  status: 'pending' | 'recording' | 'checking' | 'done' | 'interrupted';
  error?: string;
  take?: string;
  attempt?: string;
  duration?: number;
  directoryId?: string;
  files?: Record<string, string>;
  needsInspection?: boolean;
};

export type Project = { key: string; player: string; clips: Clip[]; revision: number };
export type RecordingSession = { project: Project; timeline: Timeline; outputRoot: string; cached: boolean };
export type Change =
  | { op: 'player'; player: string }
  | { op: 'save'; cut: Cut; id?: string }
  | { op: 'remove' | 'retry' | 'record'; id: string };

export type LibraryDemo = { filePath: string; checksum: string };
export type LibraryRequest = { op: 'clear-all'; demos: LibraryDemo[] } | { op: 'clear' | 'delete'; demo: LibraryDemo };
export type LibraryResult = { closed: boolean; incomplete?: boolean };
export type LibraryPreview = { ticket: string; sidecars: number; demos: number };

export type RecorderRequest = { key: string; revision: number; change: Change };
export type Result<T> = { value: T } | { error: string };

export function validCut(cut: Cut, timeline: Timeline) {
  return (
    Number.isSafeInteger(cut.start) &&
    Number.isSafeInteger(cut.end) &&
    cut.start >= 0 &&
    cut.start < cut.end &&
    cut.end <= timeline.tickCount &&
    timeline.players.some((player) => player.steamId === cut.player)
  );
}

export function formatTime(tick: number, rate: number) {
  const ms = Math.round((tick * 1000) / rate);
  return (
    [Math.floor(ms / 60000), Math.floor(ms / 1000) % 60].map((part) => String(part).padStart(2, '0')).join(':') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  );
}

export function parseTime(value: string, rate: number) {
  const match = /^(?:(\d+):)?([0-5]?\d(?:\.\d{1,3})?)$/.exec(value.trim());
  return match ? Math.round((Number(match[1] ?? 0) * 60 + Number(match[2])) * rate) : Number.NaN;
}
