import React, { useEffect, useEffectEvent, useRef, useState } from 'react';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import type { RecordingSession } from 'csdm/common/pov';
import type { Demo } from 'csdm/common/types/demo';
import { Game } from 'csdm/common/types/counter-strike';
import { Status } from 'csdm/common/types/status';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { useFetchDemos } from 'csdm/ui/demos/use-fetch-demos';
import { useDemosState } from 'csdm/ui/demos/use-demos-state';
import { useFolders } from 'csdm/ui/settings/folders/use-folders';
import { useAddFolder } from 'csdm/ui/settings/folders/use-add-folder';
import { useUpdateSettings } from 'csdm/ui/settings/use-update-settings';
import { folderRemoved } from 'csdm/ui/settings/folders/folder-actions';
import { useDispatch } from 'csdm/ui/store/use-dispatch';
import { PovProgress } from './progress';
import { Recorder } from './recorder';
import { usePovLabel } from './use-pov-label';
import { buttonClassName, fieldClassName } from './timeline';

export function Library() {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const folders = useFolders();
  const add = useAddFolder();
  const update = useUpdateSettings();
  const dispatch = useDispatch();
  const scan = useFetchDemos();
  const { entities, status, progress } = useDemosState();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<{ file: string; session: RecordingSession }>();
  const [ready, setReady] = useState(false);
  const recovered = useRef(false);
  const scanning = useRef(false);
  const list = entities;
  const locked = busy || !ready || !!loading;
  const refresh = async () => {
    if (scanning.current || locked) return;
    scanning.current = true;
    try {
      await scan({ games: [Game.CS2] });
    } finally {
      scanning.current = false;
    }
  };
  useEffect(() => {
    if (recovered.current) return;
    recovered.current = true;
    void client
      .send({ name: Message.RecoverPov })
      .then((result) => {
        if ('error' in result) setError(result.error);
        else if (!result.value) setError(l('recovery'));
      })
      .catch(() => setError(l('failedSave')))
      .finally(() => setReady(true));
  }, [client, l]);
  const refreshFromEffect = useEffectEvent(refresh);
  useEffect(() => {
    if (status === Status.Idle && !locked) void refreshFromEffect();
  }, [status, locked]);
  useEffect(() => {
    if (locked || status === Status.Loading || !folders.length) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshFromEffect();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [locked, status, folders]);
  const remove = async (folder: string) => {
    await update({ folders: folders.filter((f) => f.path !== folder) }, { preserveSourceArray: true });
    dispatch(folderRemoved(folder));
  };
  const open = async (demo: Demo) => {
    if (locked) return;
    setError('');
    setLoading(demo.filePath);
    setSelected(undefined);
    try {
      const result = await client.send({ name: Message.OpenPov, payload: demo.filePath });
      if ('error' in result) setError(result.error);
      else setSelected({ file: demo.filePath, session: result.value });
    } catch {
      setError(l('openError'));
    } finally {
      setLoading('');
    }
  };
  const visible = list
    .filter((d) => (d.name + ' ' + d.mapName).toLowerCase().includes(query.toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="flex size-full text-body text-gray-900">
      <aside className="flex w-1/4 shrink-0 flex-col gap-12 border-r border-gray-300 bg-gray-75 p-16">
        <div className="flex items-center justify-between gap-8">
          <h2 className="text-body-strong">
            {l('library')} · {visible.length}
          </h2>
          <button
            title={l('refresh')}
            className={buttonClassName}
            disabled={locked || status === Status.Loading}
            onClick={refresh}
          >
            ↻
          </button>
        </div>
        <details open={!folders.length}>
          <summary className="cursor-pointer text-gray-700">
            {l('folders')} · {folders.length}
          </summary>
          {folders.map((f) => (
            <div className="flex items-center justify-between gap-4 py-4" key={f.path}>
              <span className="truncate text-caption" title={f.path}>
                {f.path}
              </span>
              <button
                className={buttonClassName}
                disabled={locked || status === Status.Loading}
                title={l('removeFolder')}
                onClick={() => remove(f.path)}
              >
                ×
              </button>
            </div>
          ))}
        </details>
        <button className={buttonClassName} onClick={add} disabled={locked || status === Status.Loading}>
          + {l('addFolder')}
        </button>
        <input
          type="search"
          placeholder={l('search')}
          aria-label={l('search')}
          className={fieldClassName}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {status === Status.Loading && (
          <progress
            className="w-full"
            aria-label={l('scan')}
            max={progress.total || 1}
            value={progress.total ? progress.current : undefined}
          />
        )}
        {status === Status.Error && <p className="text-red-600">{l('failed')}</p>}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto">
          {!visible.length && status === Status.Success && (
            <p className="py-16 text-caption text-gray-600">{l('empty')}</p>
          )}
          {visible.map((d) => (
            <button
              key={d.filePath}
              className={
                'flex cursor-pointer flex-col items-start gap-4 rounded-8 border p-12 text-left ' +
                (d.filePath === (loading || selected?.file)
                  ? 'border-blue-500 bg-blue-500/10'
                  : 'border-transparent hover:bg-gray-200')
              }
              title={d.filePath}
              disabled={locked}
              onClick={() => open(d)}
            >
              <span className="w-full truncate text-body-strong">{d.name}</span>
              <span className="w-full truncate text-caption text-gray-700">
                {d.mapName} · {new Date(d.date).toLocaleDateString()}
              </span>
            </button>
          ))}
        </div>
      </aside>
      {selected ? (
        <Recorder session={selected.session} onBusy={setBusy} />
      ) : (
        <div className="flex flex-1 flex-col items-center justify-center gap-16 bg-gray-50 p-24 text-center">
          <span className="text-body-strong tracking-wide text-blue-500">{l('brand')}</span>
          <h1 className="text-title">{loading ? loading.split(/[\\/]/).pop() : l('idle')}</h1>
          {loading ? <PovProgress /> : <p className="text-gray-700">{l('intro')}</p>}
          {error && (
            <p className="text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
