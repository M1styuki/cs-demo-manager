import { Game } from 'csdm/common/types/counter-strike';
import { useSelector } from 'csdm/ui/store/use-selector';
import { assetUrl } from './asset-url';
import { StudioDialog, StudioIcon } from './studio-controls';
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
import { usePovLabel } from './use-pov-label';

type Props = {
  session: RecordingSession;
  file: string;
  browsing: boolean;
  browse: () => void;
  onBusy: (busy: boolean) => void;
};

export function Recorder({ session, file, browsing, browse, onBusy }: Props) {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const { timeline, cached } = session;
  const thumbnail = useSelector(
    (s) => s.maps.entities.find((m) => m.game === Game.CS2 && m.name === timeline.mapName)?.thumbnailFilePath,
  );
  const [project, setProject] = useState(session.project);
  const [cut, setCut] = useState<Cut>({ start: 0, end: 0, player: project.player });
  const [edit, setEdit] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState('');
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
  const playerOptions = timeline.players.map((p) => (
    <option key={p.steamId} value={p.steamId}>
      {p.name}
    </option>
  ));
  const select = (clip: Clip) => {
    setQueueOpen(false);
    setSelectedId(clip.id);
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
        <summary>{l(queueOpen ? 'retryHint' : 'failedSave')}</summary>
        {error}
      </details>
      <button onClick={() => setError('')} aria-label={l('close')}>
        <StudioIcon name="close" />
      </button>
    </div>
  );
  return (
    <main className="pov-recorder">
      <header className="pov-session">
        <button onClick={browse} disabled={busy} className="library-toggle" title={l('openLibrary')}>
          <StudioIcon name="folder" size={20} />
          {l('openLibrary')}
        </button>
        <div data-demo="">
          {thumbnail && (
            <img
              alt=""
              src={assetUrl(thumbnail)}
              onError={(e) => {
                e.currentTarget.hidden = true;
              }}
            />
          )}
          <div>
            <h1 className="truncate" title={file}>
              {file.split(/[\\/]/).pop()}
            </h1>
            <span data-info="" className="truncate">
              {timeline.mapName} · {timeline.rounds.length} {l('round')} · {at(timeline.tickCount).slice(0, -4)}
            </span>
          </div>
          {cached && (
            <span data-cache="" title={timeline.tickrate + ' ' + l('rate')}>
              <StudioIcon name="check" size={13} />
              {l('cached')}
            </span>
          )}
        </div>
        <button data-shortcuts="" onClick={() => setHelp(true)} title={l('help')}>
          <StudioIcon name="keyboard" size={19} />
          {l('help')}
        </button>
        <label>
          {l('defaultPlayer')}
          <select
            className="pov-field"
            value={project.player}
            disabled={busy}
            onChange={(e) => change({ op: 'player', player: e.target.value })}
          >
            {playerOptions}
          </select>
        </label>
        <button data-open-queue="" data-recording={!!active} className="pov-button" onClick={() => setQueueOpen(true)}>
          <StudioIcon name="queue" size={19} />
          {l(active ? 'recording' : 'queue')}
          <span className="pov-count">{project.clips.length}</span>
        </button>
      </header>
      <fieldset disabled={busy}>
        <EventTimeline
          busy={busy || browsing || queueOpen || help}
          key={edit ?? 'draft' + selectedId}
          timeline={timeline}
          cut={cut}
          setCut={setCut}
        >
          <label data-view="" title={l('focus')}>
            {l('pov')}
            <select
              className="pov-field"
              value={cut.player}
              onChange={(e) => setCut({ ...cut, player: e.target.value })}
            >
              {playerOptions}
            </select>
          </label>
          {edit && (
            <button className="pov-button" onClick={reset}>
              {l('cancelEdit')}
            </button>
          )}
          <button
            className="pov-primary"
            title={validCut(cut, timeline) ? l(edit ? 'save' : 'add') : l('selectRange')}
            disabled={!validCut(cut, timeline)}
            onClick={() => change({ op: 'save', cut, id: edit })}
          >
            <StudioIcon name={edit ? 'check' : 'add'} />
            {l(edit ? 'save' : 'add')}
          </button>
        </EventTimeline>
      </fieldset>
      {!queueOpen && problem}
      {notice && !queueOpen && (
        <div role="status">
          <StudioIcon name="check" />
          {notice}
        </div>
      )}
      {help && (
        <StudioDialog title={l('help')} close={() => setHelp(false)}>
          <dl data-shortcut-list="">
            <div>
              <dt>{l('playToggle')}</dt>
              <dd>
                <kbd>{l('spaceKey')}</kbd>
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
              <dt>{l('timelineZoom')}</dt>
              <dd>
                <kbd>{l('wheel')}</kbd>
                <kbd>{'−'}</kbd>
                <kbd>{'+'}</kbd>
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
        <StudioDialog title={l('queue')} close={() => setQueueOpen(false)}>
          <div data-queue="">
            <div data-controls="">
              <strong>
                {l('done')} {completed} / {project.clips.length}
              </strong>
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
                {l('output')} · {session.outputRoot}
              </summary>
              <span>{l('format')}</span>
            </details>
            {active && <PovProgress key={active} recording={true} />}

            {edit && <p>{l('editFirst')}</p>}
            {problem}
            {!project.clips.length && <p>{l('noClips')}</p>}
            <ol className="flex flex-col gap-8">
              {project.clips.map((clip, i) => {
                const status = active === clip.id ? 'recording' : clip.status;
                return (
                  <li key={clip.id} data-editing={edit === clip.id}>
                    <div className="flex flex-wrap items-center gap-12">
                      <button data-clip="" disabled={busy} onClick={() => select(clip)}>
                        {String(i + 1).padStart(2, '0')} ·{' '}
                        {timeline.players.find((p) => p.steamId === clip.player)?.name}
                      </button>
                      <span className="tabular-nums" title={clip.start + ' — ' + clip.end}>
                        {at(clip.start)} – {at(clip.end)}
                      </span>
                      <span
                        className={
                          'ml-auto text-body-strong ' +
                          (status === 'done'
                            ? 'text-green-600'
                            : status === 'interrupted'
                              ? 'text-red-600'
                              : 'text-gray-700')
                        }
                      >
                        {l(status)}
                      </span>
                      {clip.take && (
                        <button
                          className="pov-link"
                          title={clip.take}
                          onClick={() => window.csdm.browseToFile(clip.take!)}
                        >
                          {clip.take.split('\\').pop()}
                        </button>
                      )}
                      {status === 'pending' && (
                        <button disabled={busy} className="pov-button" onClick={() => select(clip)}>
                          {l('edit')}
                        </button>
                      )}
                      {status === 'interrupted' && (
                        <button
                          disabled={busy}
                          className="pov-button"
                          onClick={() => change({ op: 'retry', id: clip.id })}
                        >
                          {l('retry')}
                        </button>
                      )}
                      {status !== 'done' && (
                        <button
                          disabled={busy}
                          className="pov-button"
                          onClick={() => change({ op: 'remove', id: clip.id })}
                        >
                          {l('remove')}
                        </button>
                      )}
                    </div>
                    {clip.error && (
                      <div role="alert">
                        {l('review')}{' '}
                        <details>
                          <summary>{l('details')}</summary>
                          {clip.error}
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
