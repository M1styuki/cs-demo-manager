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

export function Library() {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const folders = useFolders();
  const add = useAddFolder();
  const update = useUpdateSettings();
  const dispatch = useDispatch();
  const scan = useFetchDemos();
  const { entities, status, progress } = useDemosState();
  const [compact, setCompact] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [openingFailed, setOpeningFailed] = useState(false);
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
    if (folders.length === 1) {
      setSelected(undefined);
      setQuery('');
    }
  };
  const open = async (demo: Demo) => {
    if (locked) return;
    setError('');
    setOpeningFailed(true);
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
  const scanningNow = status === Status.Loading;
  const firstRun = !folders.length;
  const addButton = (
    <button className="pov-primary" onClick={add} disabled={locked || scanningNow}>
      <span aria-hidden="true">＋</span>
      {l(firstRun ? 'addSource' : 'choose')}
    </button>
  );
  return (
    <div className="pov-shell" data-compact={!!selected && compact}>
      {selected && (
        <button
          className="library-toggle"
          aria-label={l('library')}
          title={l('library')}
          onClick={() => setCompact(!compact)}
        >
          {compact ? '›' : '‹'}
        </button>
      )}
      <aside>
        <header>
          <h2>{l('library')}</h2>
          <span className="pov-count">{list.length}</span>
          <button
            className="pov-refresh"
            aria-label={l('refresh')}
            title={l('refresh')}
            disabled={locked || scanningNow}
            onClick={refresh}
          >
            <svg viewBox="0 0 24 24" width="17" height="17">
              <path d="M20 5v6h-6M4 19v-6h6M20 11a8.2 8.2 0 0 0-15-4M4 13a8.2 8.2 0 0 0 15 4" />
            </svg>
          </button>
        </header>
        <label className="pov-search">
          <svg viewBox="0 0 24 24" width="17" height="17">
            <circle cx="10.5" cy="10.5" r="6.5" />
            <path d="m16 16 5 5" />
          </svg>
          <input
            type="search"
            placeholder={l('search')}
            aria-label={l('search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {scanningNow && (
          <progress
            aria-label={l('scan')}
            max={progress.total || 1}
            value={progress.total ? progress.current : undefined}
          />
        )}
        {status === Status.Error && <p role="alert">{l('failed')}</p>}
        <div className="pov-files">
          {!visible.length && !scanningNow && <p>{l('empty')}</p>}
          {visible.map((d) => (
            <button
              key={d.filePath}
              aria-current={d.filePath === (loading || selected?.file)}
              title={d.filePath}
              disabled={locked}
              onClick={() => open(d)}
            >
              <span>
                <strong>{d.mapName}</strong>
                <time>{new Date(d.date).toLocaleDateString('zh-CN')}</time>
              </span>
              <span className="truncate">{d.name}</span>
            </button>
          ))}
        </div>
        {!firstRun && (
          <details className="pov-folders">
            <summary>
              {l('folders')} · {folders.length}
            </summary>
            {folders.map((f) => (
              <div key={f.path}>
                <span className="truncate" title={f.path}>
                  {f.path}
                </span>
                <button
                  disabled={locked || scanningNow}
                  title={l('removeFolder')}
                  aria-label={l('removeFolder')}
                  onClick={() => remove(f.path)}
                >
                  ×
                </button>
              </div>
            ))}
          </details>
        )}
        {!firstRun && addButton}
      </aside>
      {selected ? (
        <Recorder session={selected.session} onBusy={setBusy} />
      ) : (
        <main className="pov-welcome">
          <div className="pov-hero">
            <svg aria-hidden="true" viewBox="0 0 440 126">
              <path d="M10 36H430M10 96H430" stroke="#334452" />
              {Array.from({ length: 53 }, (_, i) => (
                <path key={i} d={'M' + (12 + i * 8) + ' 36v' + (i % 4 === 0 ? -12 : -5)} stroke="#506176" />
              ))}
              <g fill="#253644">
                <rect x="14" y="44" width="96" height="44" rx="5" />
                <rect x="116" y="44" width="110" height="44" rx="5" />
                <rect x="232" y="44" width="80" height="44" rx="5" />
                <rect x="318" y="44" width="108" height="44" rx="5" />
              </g>
              <rect x="134" y="40" width="168" height="52" rx="5" fill="#103f3c" stroke="currentColor" />
              <path stroke="currentColor" strokeWidth="6" strokeLinecap="round" d="M134 41v50M302 41v50" />
              <g fill="currentColor">
                <path d="m212 55 18 11-18 11z" />
                <circle cx="163" cy="66" r="4" />
                <circle cx="276" cy="66" r="4" />
              </g>
              <path d="M197 17h10l-5 8zM202 25v81" fill="#ffc07b" stroke="#ffc07b" />
            </svg>
            <h1>
              {loading
                ? loading.split(/[\\/]/).pop()
                : firstRun
                  ? l('firstRun')
                  : list.length
                    ? l('idle')
                    : l('emptyHint')}
            </h1>
            {loading ? <PovProgress /> : <p>{l(firstRun || !list.length ? 'chooseHint' : 'intro')}</p>}
            {error && (
              <div role="alert">
                <p>{l(openingFailed ? 'invalidDemo' : 'recovery')}</p>
                <details>
                  <summary>{l('details')}</summary>
                  {error}
                </details>
              </div>
            )}
            {firstRun && addButton}
          </div>
          <footer>
            <span>{l('ready')}</span> {l('format')}
          </footer>
        </main>
      )}
    </div>
  );
}
