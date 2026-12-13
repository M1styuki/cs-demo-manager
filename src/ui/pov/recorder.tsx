import { clsx } from 'clsx';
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
import { EventTimeline, buttonClassName, fieldClassName, primaryClassName } from './timeline';
import { usePovLabel } from './use-pov-label';

type Props = { session: RecordingSession; onBusy: (busy: boolean) => void };

export function Recorder({ session, onBusy }: Props) {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const { timeline, cached } = session;
  const [project, setProject] = useState(session.project);
  const [cut, setCut] = useState<Cut>({ start: 0, end: 0, player: project.player });
  const [edit, setEdit] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState('');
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
    setEdit(clip.status === 'pending' ? clip.id : undefined);
    setCut({ start: clip.start, end: clip.end, player: clip.player });
    setError('');
  };
  return (
    <main className="pov-recorder flex min-w-0 flex-1 flex-col gap-16 overflow-y-auto bg-gray-50 p-20">
      <header className="pov-session flex flex-wrap items-center gap-12">
        <h1 className="text-subtitle">{timeline.mapName}</h1>
        <span className="text-caption text-gray-700 tabular-nums">
          {at(timeline.tickCount)} · {timeline.tickrate} {l('rate')} · {timeline.rounds.length} {l('round')}
        </span>
        {cached && <span className="rounded-4 bg-gray-200 px-8 py-4 text-caption">{l('cached')}</span>}
        <label className="ml-auto flex items-center gap-8">
          {l('defaultPlayer')}
          <select
            className={fieldClassName}
            value={project.player}
            disabled={busy}
            onChange={(e) => change({ op: 'player', player: e.target.value })}
          >
            {playerOptions}
          </select>
        </label>
      </header>
      <fieldset disabled={busy} className="flex min-w-0 flex-col gap-12">
        <EventTimeline busy={busy} key={edit ?? 'draft'} timeline={timeline} cut={cut} setCut={setCut} />
        <div className="flex flex-wrap items-center gap-12">
          <label className="flex items-center gap-8">
            {l('pov')}
            <select
              className={fieldClassName}
              value={cut.player}
              onChange={(e) => setCut({ ...cut, player: e.target.value })}
            >
              {playerOptions}
            </select>
          </label>
          <span className="text-caption text-gray-700">{l('focus')}</span>
          <div className="ml-auto flex items-center gap-8">
            {edit && (
              <button
                className={buttonClassName}
                onClick={() => {
                  setEdit(undefined);
                  setCut({ player: project.player, start: 0, end: 0 });
                }}
              >
                {l('cancel')}
              </button>
            )}
            <button
              className={primaryClassName}
              disabled={!validCut(cut, timeline)}
              onClick={() => change({ op: 'save', cut, id: edit })}
            >
              {l(edit ? 'save' : 'add')}
            </button>
          </div>
        </div>
      </fieldset>
      <div className="flex items-center gap-12 border-t border-gray-300 pt-16">
        <h2>
          {l('queue')} · {project.clips.filter((c) => c.status === 'done').length} / {project.clips.length}
        </h2>
        <span className="text-caption text-gray-700">
          {busy && !active ? l('saving') : project.revision > 0 ? l('saved') : ''}
        </span>
        {active ? (
          <button
            className={clsx(buttonClassName, 'ml-auto')}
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
            className={clsx(primaryClassName, 'ml-auto')}
            disabled={busy || !!edit || pending?.status !== 'pending'}
            onClick={run}
          >
            ▶ {l('start')}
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
      {error && (
        <div role="alert" className="text-red-600">
          {l('retryHint')}{' '}
          <details>
            <summary>{l('details')}</summary>
            {error}
          </details>
        </div>
      )}
      {!project.clips.length && (
        <p className="rounded-8 border border-dashed border-gray-300 p-20 text-center text-gray-600">{l('noClips')}</p>
      )}
      <ol className="flex flex-col gap-8">
        {project.clips.map((clip, i) => {
          const status = active === clip.id ? 'recording' : clip.status;
          return (
            <li
              key={clip.id}
              className={
                'rounded-8 border p-12 ' + (edit === clip.id ? 'border-blue-500' : 'border-gray-300 bg-gray-75')
              }
            >
              <div className="flex flex-wrap items-center gap-12">
                <button
                  className="cursor-pointer text-body-strong hover:text-blue-500"
                  disabled={busy}
                  onClick={() => select(clip)}
                >
                  {String(i + 1).padStart(2, '0')} · {timeline.players.find((p) => p.steamId === clip.player)?.name}
                </button>
                <span className="text-caption tabular-nums" title={clip.start + ' — ' + clip.end}>
                  {at(clip.start)} – {at(clip.end)}
                </span>
                <span
                  className={
                    'ml-auto text-body-strong ' +
                    (status === 'done' ? 'text-green-600' : status === 'interrupted' ? 'text-red-600' : 'text-gray-700')
                  }
                >
                  {l(status)}
                </span>
                {clip.take && (
                  <button
                    className="cursor-pointer text-blue-600"
                    title={clip.take}
                    onClick={() => window.csdm.browseToFile(clip.take!)}
                  >
                    {clip.take.split('\\').pop()}
                  </button>
                )}
                {status === 'pending' && (
                  <button disabled={busy} className={buttonClassName} onClick={() => select(clip)}>
                    {l('edit')}
                  </button>
                )}
                {status === 'interrupted' && (
                  <button
                    disabled={busy}
                    className={buttonClassName}
                    onClick={() => change({ op: 'retry', id: clip.id })}
                  >
                    {l('retry')}
                  </button>
                )}
                {status !== 'done' && (
                  <button
                    disabled={busy}
                    className={buttonClassName}
                    onClick={() => change({ op: 'remove', id: clip.id })}
                  >
                    {l('remove')}
                  </button>
                )}
              </div>
              {clip.error && (
                <div className="mt-8 text-caption text-red-600">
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
    </main>
  );
}
