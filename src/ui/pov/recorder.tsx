import takeMark from 'csdm/ui/icons/take.svg?url';
import { TeamNumber } from 'csdm/common/types/counter-strike';
import { mapTitle } from './library-model';
import { ReplayTools, StudioDialog, StudioIcon } from './studio-controls';
import { PovProgress } from './progress';
import React, { useEffect, useRef, useState } from 'react';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import {
  formatTime,
  validCut,
  type Change,
  type Clip,
  type Cut,
  type Project,
  type RecordingSession,
} from 'csdm/common/pov';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { EventTimeline } from './timeline';
import { teamOrder } from './replay-model';
import { usePovLabel } from './use-pov-label';

export type ReplayDraft = { key: string; revision: number; cut: Cut; edit?: string };

type Props = {
  session: RecordingSession;
  file: string;
  draft?: ReplayDraft;
  onHome: (draft: ReplayDraft) => void;
  onBusy: (busy: boolean) => void;
};

type PlayerPickerProps = {
  players: RecordingSession['timeline']['players'];
  sides?: Record<string, TeamNumber>;
  value: string;
  label: string;
  disabled?: boolean;
  choose: (id: string) => void;
};

function PlayerPicker({ players, sides, value, label, disabled, choose }: PlayerPickerProps) {
  const team = (id: string) => (sides?.[id] === TeamNumber.CT ? 'ct' : sides?.[id] === TeamNumber.T ? 't' : undefined);
  const icon = (id: string) => (
    <StudioIcon name={team(id) === 'ct' ? 'defense' : team(id) === 't' ? 'attack' : 'person'} size={18} />
  );
  return (
    <div data-player-picker="" data-team={team(value)}>
      {icon(value)}
      <select
        className="pov-field"
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => choose(e.target.value)}
      >
        {players.map((p) => (
          <option key={p.steamId} value={p.steamId} data-team={team(p.steamId)} aria-label={p.name}>
            {icon(p.steamId)}
            <span className="truncate">{p.name}</span>
          </option>
        ))}
      </select>
    </div>
  );
}

export function Recorder({ session, file, draft, onHome, onBusy }: Props) {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const { timeline, cached } = session;
  const [project, setProject] = useState(session.project);
  // Unqueued marks belong to this exact revision of the last replay.
  const resume = draft?.key === project.key && draft.revision === project.revision ? draft : undefined;
  const [cut, setCut] = useState<Cut>(resume?.cut ?? { start: 0, end: 0, player: project.player });
  const [edit, setEdit] = useState(resume?.edit);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [roundIndex, setRoundIndex] = useState(0);
  const sides = timeline.rounds[roundIndex]?.playerSides;
  const teams = teamOrder(sides?.[project.player]);
  const rank = (id: string) => (sides?.[id] === teams[0] ? 0 : sides?.[id] === teams[1] ? 1 : 2);
  const orderedPlayers = timeline.players.toSorted(
    (a, b) => rank(a.steamId) - rank(b.steamId) || a.steamId.localeCompare(b.steamId),
  );
  const [queueOpen, setQueueOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [clipJump, setClipJump] = useState<{ tick: number }>();
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(setNotice, 2400, '');
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [active, setActive] = useState('');
  const [help, setHelp] = useState(false);
  const [pausing, setPausing] = useState(false);
  const pause = useRef(false);
  const lock = useRef(false);
  const pending = project.clips.find((c) => c.status !== 'done');
  const at = (tick: number) => formatTime(tick, timeline.tickrate);
  useEffect(
    () => () => {
      pause.current = true;
    },
    [],
  );

  async function send(state: Project, change: Change) {
    const result = await client.send({
      name: Message.ChangePov,
      payload: { key: state.key, revision: state.revision, change },
    });
    if ('error' in result) throw new Error(result.error);
    setProject(result.value);
    return result.value;
  }

  async function perform(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    onBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : l('failedSave'));
    } finally {
      lock.current = false;
      setBusy(false);
      onBusy(false);
      setActive('');
      setPausing(false);
    }
  }

  const change = (op: Change) =>
    perform(async () => {
      const updated = await send(project, op);
      if (op.op === 'player' && !edit) setCut({ ...cut, player: op.player });
      if (op.op === 'save') setNotice(l(edit ? 'clipSaved' : 'newClip'));
      if (op.op === 'save' || (op.op === 'remove' && op.id === edit)) {
        setEdit(undefined);
        setCut({ player: updated.player, start: 0, end: 0 });
      }
    });
  const run = () =>
    perform(async () => {
      pause.current = false;
      let state = project;
      while (!pause.current) {
        const next = state.clips.find((c) => c.status !== 'done');
        if (!next || next.status !== 'pending') break;
        setActive(next.id);
        state = await send(state, { op: 'record', id: next.id });
        if (state.clips.find((c) => c.id === next.id)?.status !== 'done') break;
      }
    });
  const select = (clip: Clip) => {
    setQueueOpen(false);
    // Seek even when reopening the same clip, without remounting the editor.
    setClipJump({ tick: clip.start });
    setEdit(clip.status === 'pending' ? clip.id : undefined);
    setCut({ start: clip.start, end: clip.end, player: clip.player });
    setError('');
  };
  const reset = () => {
    setEdit(undefined);
    setCut({ player: project.player, start: 0, end: 0 });
    setError('');
  };
  const completed = project.clips.filter((c) => c.status === 'done').length;
  const problem = error && (
    <div role="alert">
      <details>
        <summary>
          <StudioIcon name="down" size={14} />
          {l(queueOpen ? 'retryHint' : 'failedSave')}
        </summary>
        <span data-details="">{error}</span>
      </details>
      <button onClick={() => setError('')} aria-label={l('close')}>
        <StudioIcon name="close" />
      </button>
    </div>
  );
  const filename = file.split(/[\\/]/).pop() || file;
  const details = [
    mapTitle(timeline.mapName),
    `${timeline.rounds.length} ${l('round')}`,
    at(timeline.tickCount).slice(0, -4),
  ].join(' · ');
  const home = () => {
    if (!lock.current) onHome({ key: project.key, revision: project.revision, cut, edit });
  };
  const tools = {
    home: (
      <button data-home="" onClick={home} disabled={busy} aria-label={l('backHome')} data-tip={l('backHome')}>
        <img width={21} height={21} src={takeMark} alt="" draggable={false} />
      </button>
    ),
    player: (
      <label data-default-pov="" data-tip={l('defaultPlayer')}>
        <span>{l('defaultPlayer')}</span>
        <PlayerPicker
          players={orderedPlayers}
          sides={sides}
          label={l('defaultPlayer')}
          value={project.player}
          disabled={busy}
          choose={(player) => change({ op: 'player', player })}
        />
      </label>
    ),
    demo: (
      <div data-demo="" data-tip={filename + ' · ' + details} className="flex min-w-0 items-center">
        <h1 className="truncate" data-tip={file}>
          {filename}
        </h1>
        <span data-info="" className="truncate">
          {details}
        </span>
        {cached && (
          <span data-cache="" data-tip={l('cached') + ' · ' + timeline.tickrate + ' ' + l('rate')}>
            <StudioIcon name="check" size={13} />
          </span>
        )}
      </div>
    ),
    shortcuts: (
      <button data-shortcuts="" onClick={() => setHelp(true)} data-tip={l('help')} aria-label={l('help')}>
        <StudioIcon name="keyboard" size={19} />
      </button>
    ),
  };
  return (
    <main className="pov-recorder">
      <ReplayTools.Provider value={tools}>
        <fieldset disabled={busy}>
          <EventTimeline
            busy={busy || queueOpen || help}
            clipJump={clipJump}
            timeline={timeline}
            defaultPlayer={project.player}
            cut={cut}
            setCut={setCut}
            onRoundChange={setRoundIndex}
          >
            <label data-view="" data-tip={l('focus')}>
              <span>{l('pov')}</span>
              <PlayerPicker
                players={orderedPlayers}
                sides={sides}
                label={l('pov')}
                value={cut.player}
                choose={(player) => setCut({ ...cut, player })}
              />
            </label>
            {edit && (
              <button
                className="pov-button"
                data-cancel-edit=""
                aria-label={l('cancelEdit')}
                onClick={reset}
                data-tip={l('cancelEdit')}
              >
                <StudioIcon name="close" size={15} />
                <span>{l('cancelEdit')}</span>
              </button>
            )}
            <button
              className="pov-primary"
              data-tip={validCut(cut, timeline) ? l(edit ? 'save' : 'add') : l('selectRange')}
              disabled={!validCut(cut, timeline)}
              onClick={() => change({ op: 'save', cut, id: edit })}
            >
              <StudioIcon name={edit ? 'check' : 'add'} />
              {l(edit ? 'save' : 'add')}
            </button>
          </EventTimeline>
        </fieldset>
      </ReplayTools.Provider>
      <button
        data-open-queue=""
        aria-label={l(active ? 'recording' : 'queue')}
        data-tip={l(active ? 'recording' : 'queue')}
        data-recording={!!active}
        className="pov-button"
        onClick={() => setQueueOpen(true)}
      >
        <StudioIcon name="queue" size={19} />
        <span data-queue-label="">{l(active ? 'recording' : 'queue')}</span>
        <span className="pov-count">{project.clips.length}</span>
      </button>
      {!queueOpen && problem}
      {notice && !queueOpen && (
        <div role="status">
          <StudioIcon name="check" />
          {notice}
        </div>
      )}
      {help && (
        <StudioDialog icon="keyboard" title={l('help')} close={() => setHelp(false)}>
          <dl data-shortcut-list="">
            <div>
              <dt>{l('playToggle')}</dt>
              <dd>
                <kbd>{l('spaceKey')}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('peekMap')}</dt>
              <dd>
                <kbd>{'H'}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('skip')}</dt>
              <dd>
                <kbd>←</kbd>
                <kbd>→</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('nudge')}</dt>
              <dd>
                <kbd>{'Shift'}</kbd> + <kbd>←</kbd>
                <kbd>→</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('markStart')}</dt>
              <dd>
                <kbd>{'I'}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('markEnd')}</dt>
              <dd>
                <kbd>{'O'}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('clearRange')}</dt>
              <dd>
                <kbd>{l('rightClickRail')}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('timelineZoom')}</dt>
              <dd>
                <kbd>{l('wheel')}</kbd>
                <kbd>{'−'}</kbd>
                <kbd>{'+'}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('browseRail')}</dt>
              <dd>
                <kbd>↑</kbd>
                <kbd>↓</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('panTime')}</dt>
              <dd>
                <kbd>{'Shift'}</kbd> + <kbd>{l('wheel')}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('restoreZoom')}</dt>
              <dd>
                <kbd>{'0'}</kbd>
              </dd>
            </div>
            <div>
              <dt>{l('resetMap')}</dt>
              <dd>
                <kbd>{l('escapeKey')}</kbd>
              </dd>
            </div>
          </dl>
        </StudioDialog>
      )}
      {queueOpen && (
        <StudioDialog icon="queue" title={l('queue')} close={() => setQueueOpen(false)}>
          <div data-queue="">
            <div data-controls="">
              <div data-completed="">
                <strong>{l('done')}</strong>
                <b>
                  {completed} / {project.clips.length}
                </b>
                {!!project.clips.length && (
                  <progress aria-label={l('done')} value={completed} max={project.clips.length} />
                )}
              </div>
              <span>{busy && !active ? l('saving') : project.revision > 0 ? l('saved') : ''}</span>
              {active ? (
                <button
                  className="pov-button"
                  disabled={pausing}
                  onClick={() => {
                    pause.current = true;
                    setPausing(true);
                  }}
                >
                  {l(pausing ? 'pausing' : 'pause')}
                </button>
              ) : (
                <button
                  className="pov-primary"
                  disabled={busy || !!edit || pending?.status !== 'pending'}
                  onClick={run}
                >
                  <StudioIcon name="play" size={15} />
                  {l('start')}
                </button>
              )}
            </div>
            <details className="pov-output">
              <summary>
                <StudioIcon size={16} name="folder" />
                <span>{l('output')}</span>
                <b data-tip={session.outputRoot} className="truncate">
                  {session.outputRoot}
                </b>
                <StudioIcon name="down" size={14} />
              </summary>
              <span>{l('format')}</span>
            </details>
            {active && <PovProgress key={active} recording={true} />}

            {edit && <p>{l('editFirst')}</p>}
            {problem}
            {!project.clips.length && (
              <div data-empty-queue="">
                <StudioIcon name="clip" size={24} />
                <strong>{l('queueEmpty')}</strong>
                <span>{l('noClips')}</span>
              </div>
            )}
            <ol className="flex flex-col gap-8">
              {project.clips.map((clip, i) => {
                const status = active === clip.id ? 'recording' : clip.status;
                const name = timeline.players.find((p) => p.steamId === clip.player)?.name ?? clip.player;
                return (
                  <li key={clip.id} data-editing={edit === clip.id}>
                    <div data-clip-row="">
                      <button
                        data-clip=""
                        disabled={busy}
                        onClick={() => select(clip)}
                        data-tip={l('viewClip') + ' · ' + name}
                      >
                        <span>{String(i + 1).padStart(2, '0')}</span>
                        <b className="truncate">{name}</b>
                      </button>
                      <time data-tip={clip.start + ' — ' + clip.end}>
                        {at(clip.start)} <span>–</span> {at(clip.end)}
                      </time>
                      <small className="tabular-nums">
                        {((clip.end - clip.start) / timeline.tickrate).toFixed(2)} s
                      </small>
                      <span data-status={status}>{l(status)}</span>
                      <div data-clip-actions="">
                        {clip.take && (
                          <button
                            className="pov-link"
                            data-tip={clip.take}
                            onClick={() => window.csdm.browseToFile(clip.take!)}
                          >
                            <StudioIcon name="folder" size={15} />
                            {clip.take.split('\\').pop()}
                          </button>
                        )}
                        {status === 'pending' && (
                          <button
                            disabled={busy}
                            data-tip={l('edit')}
                            aria-label={l('edit')}
                            onClick={() => select(clip)}
                          >
                            <StudioIcon name="edit" size={16} />
                          </button>
                        )}
                        {status === 'interrupted' && (
                          <button
                            disabled={busy}
                            data-tip={l('retry')}
                            aria-label={l('retry')}
                            onClick={() => change({ op: 'retry', id: clip.id })}
                          >
                            <StudioIcon name="undo" size={16} />
                          </button>
                        )}
                        {status !== 'done' && (
                          <button
                            data-delete=""
                            disabled={busy}
                            data-tip={l('remove')}
                            aria-label={l('remove')}
                            onClick={() => change({ op: 'remove', id: clip.id })}
                          >
                            <StudioIcon name="trash" size={16} />
                          </button>
                        )}
                      </div>
                    </div>
                    {clip.error && (
                      <div role="alert">
                        {l('review')}{' '}
                        <details>
                          <summary>
                            <StudioIcon name="down" size={14} />
                            {l('details')}
                          </summary>
                          <span data-details="">{clip.error}</span>
                        </details>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </StudioDialog>
      )}
    </main>
  );
}
