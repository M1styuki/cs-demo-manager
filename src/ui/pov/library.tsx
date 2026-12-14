import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import { formatTime, type RecordingSession } from 'csdm/common/pov';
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
import { useSelector } from 'csdm/ui/store/use-selector';
import { StudioDialog, StudioHints, StudioIcon } from './studio-controls';
import { assetUrl } from './asset-url';
import { PovProgress } from './progress';
import { FilmStrip } from './film-strip';
import { Recorder } from './recorder';
import { usePovLabel } from './use-pov-label';

import {
  mapTitle,
  folderName,
  demoLength,
  orderOptions,
  libraryMatches,
  type LibraryOrder,
  type LibraryFilter,
} from './library-model';

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function Thumbnail({ path }: { path?: string }) {
  const [failed, setFailed] = useState(false);
  return path && !failed ? (
    <img src={assetUrl(path)} alt="" loading="lazy" onError={() => setFailed(true)} />
  ) : (
    <StudioIcon name="map" size={20} />
  );
}

export function Library() {
  const l = usePovLabel();
  const client = useWebSocketClient();
  const folders = useFolders();
  const add = useAddFolder();
  const update = useUpdateSettings();
  const dispatch = useDispatch();
  const scan = useFetchDemos();
  const { entities, status, progress } = useDemosState();
  const [drawer, setDrawer] = useState(false);
  const maps = useSelector((s) => s.maps.entities);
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
  const [filter, setFilter] = useState<LibraryFilter>({});
  const [order, setOrder] = useState<LibraryOrder>('latestFirst');
  const [grid, setGrid] = useState(true);
  const search = useRef<HTMLInputElement>(null);
  const thumbnails = useMemo(
    () => new Map(maps.filter((m) => m.game === Game.CS2).map((m) => [m.name, m.thumbnailFilePath])),
    [maps],
  );
  const counts = useMemo(() => {
    const grouped = new Map<string, number>();
    for (const d of list) grouped.set(d.mapName, (grouped.get(d.mapName) ?? 0) + 1);
    return [...grouped].sort(([a, n], [b, k]) => k - n || a.localeCompare(b));
  }, [list]);
  const visible = useMemo(() => libraryMatches(list, query, filter, order), [list, query, filter, order]);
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
  useEffect(() => {
    if (selected && !drawer) return;
    const find = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && search.current) {
        event.preventDefault();
        search.current.focus();
        search.current.select();
      }
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, [selected, drawer]);
  const remove = async (folder: string) => {
    await update({ folders: folders.filter((f) => f.path !== folder) }, { preserveSourceArray: true });
    dispatch(folderRemoved(folder));
    if (filter.folder === folder || folders.length === 1) setFilter({});
    if (folders.length === 1) {
      setDrawer(false);
      setSelected(undefined);
      setQuery('');
    }
  };
  const open = async (demo: Demo) => {
    if (locked) return;
    setDrawer(false);
    if (selected?.file === demo.filePath) return;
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
  const scanningNow = status === Status.Loading;
  const firstRun = !folders.length;
  const addButton = (
    <button className="pov-primary" onClick={add} disabled={locked || scanningNow}>
      <StudioIcon name="add" />
      {l(firstRun ? 'addSource' : 'choose')}
    </button>
  );
  const alert = error && (
    <div role="alert">
      <p>{l(openingFailed ? 'invalidDemo' : 'recovery')}</p>
      <details>
        <summary>{l('details')}</summary>
        {error}
      </details>
    </div>
  );
  const sources = (
    <div className="pov-folders">
      <h2>{l('folders')}</h2>
      {folders.map(({ path }) => (
        <div key={path} data-source="">
          <button
            aria-pressed={filter.folder === path}
            onClick={() => setFilter(filter.folder === path ? {} : { folder: path })}
            title={path}
          >
            <StudioIcon name="folder" size={17} />
            <span className="truncate">{folderName(path)}</span>
          </button>
          <button
            disabled={locked || scanningNow}
            title={l('removeFolder')}
            aria-label={l('removeFolder') + ' · ' + path}
            onClick={() => remove(path)}
          >
            <StudioIcon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
  const heading = filter.map ? mapTitle(filter.map) : filter.folder ? folderName(filter.folder) : l('allDemos');
  const cards = grid && !selected;
  const library = (
    <section data-browser="" aria-label={l('library')}>
      <header>
        {!selected && (
          <h1 className="flex min-w-0 items-center gap-12">
            <span className="truncate" title={filter.folder ?? filter.map}>
              {heading}
            </span>
            <span className="pov-count">{visible.length}</span>
          </h1>
        )}
        <label className="pov-search">
          <StudioIcon name="search" size={17} />
          <input
            ref={search}
            type="search"
            placeholder={l('search')}
            aria-label={l('search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!query && <kbd>{l(window.csdm.isMac ? 'findMac' : 'findKey')}</kbd>}
        </label>
        <button
          className="pov-refresh"
          aria-label={l('refresh')}
          data-tip={l('refresh')}
          disabled={locked || scanningNow}
          onClick={refresh}
        >
          <StudioIcon name="refresh" size={17} />
        </button>
      </header>
      <div data-scan="">
        {scanningNow && (
          <progress
            aria-label={l('scan')}
            max={progress.total || 1}
            value={progress.total ? progress.current : undefined}
          />
        )}
      </div>
      {status === Status.Error && <p role="alert">{l('failed')}</p>}
      {alert}
      <div data-browse-tools="" className="flex items-center gap-12">
        <label className="relative flex min-w-0 items-center" title={l('sortBy')}>
          <StudioIcon name="sort" size={16} />
          <select
            className="pov-field"
            aria-label={l('sortBy')}
            value={order}
            onChange={(e) => setOrder(e.target.value as LibraryOrder)}
          >
            {orderOptions.map((o) => (
              <option value={o} key={o}>
                {l(o)}
              </option>
            ))}
          </select>
        </label>
        {selected && (filter.map || filter.folder) && (
          <button className="pov-link" title={l('clearFilter')} onClick={() => setFilter({})}>
            <span className="truncate">{heading}</span>
            <StudioIcon name="close" size={14} />
          </button>
        )}
        {!selected && (
          <div data-views="" className="ml-auto flex items-center">
            {([true, false] as const).map((mode) => (
              <button
                key={String(mode)}
                data-tip={l(mode ? 'gridView' : 'listView')}
                aria-label={l(mode ? 'gridView' : 'listView')}
                aria-pressed={grid === mode}
                onClick={() => setGrid(mode)}
              >
                <StudioIcon name={mode ? 'grid' : 'list'} size={17} />
              </button>
            ))}
          </div>
        )}
      </div>
      <div
        className="pov-files"
        key={JSON.stringify([filter, query, order, cards])}
        data-grid-view={cards}
        data-few={visible.length <= 2}
      >
        {!visible.length && !scanningNow && (
          <div data-no-files="">
            <StudioIcon name={query ? 'search' : 'film'} size={32} />
            <p>{l(query ? 'noResults' : filter.folder ? 'noDemos' : 'emptyHint')}</p>
            {(query || filter.map || filter.folder) && (
              <button
                className="pov-link"
                onClick={() => {
                  setFilter({});
                  setQuery('');
                }}
              >
                {l('clearFilter')}
              </button>
            )}
          </div>
        )}
        {!selected && !cards && visible.length > 0 && (
          <div data-file-head="" aria-hidden="true">
            <span>{l('fileName')}</span>
            <span>{l('mapFilter')}</span>
            <span>{l('dateLabel')}</span>
            <span>{l('durationLabel')}</span>
          </div>
        )}
        {visible.map((d) => {
          const filename = d.filePath.split(/[\\/]/).pop() || d.filePath;
          const current = d.filePath === selected?.file;
          const duration = demoLength(d);
          const date = new Date(d.date);
          return (
            <button
              key={d.filePath}
              aria-current={current}
              title={d.filePath}
              aria-label={filename + ' · ' + l(current ? 'currentDemo' : 'viewDemo')}
              disabled={locked}
              onClick={() => open(d)}
            >
              <span data-thumbnail="">
                <Thumbnail key={d.mapName} path={thumbnails.get(d.mapName)} />
              </span>
              <strong className="truncate">{filename}</strong>
              <span data-map-title="" title={d.mapName} className="truncate">
                {mapTitle(d.mapName)}
              </span>
              <time data-date="">{Number.isNaN(date.getTime()) ? '—' : dateFormat.format(date)}</time>
              <time data-run-time="">{duration > 0 ? formatTime(duration, 1).slice(0, -4) : l('unknownTime')}</time>
              <span data-open-file="">
                <StudioIcon name={current ? 'check' : cards ? 'play' : 'right'} size={cards ? 18 : 16} />
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <>
          <details data-drawer-sources="">
            <summary>
              {l('folders')} · {folders.length}
            </summary>
            {sources}
          </details>
          {addButton}
        </>
      )}
    </section>
  );
  return (
    <div className="pov-shell">
      <StudioHints />
      {selected ? (
        <>
          <Recorder
            session={selected.session}
            file={selected.file}
            onBusy={setBusy}
            browsing={drawer}
            browse={() => setDrawer(true)}
          />
          {drawer && (
            <StudioDialog icon="folder" drawer={true} title={l('library')} close={() => setDrawer(false)}>
              {library}
            </StudioDialog>
          )}
        </>
      ) : firstRun || loading ? (
        <main className="pov-welcome">
          <div className="pov-hero">
            <FilmStrip />

            <h1>{loading ? loading.split(/[\\/]/).pop() : l('firstRun')}</h1>
            {loading ? <PovProgress /> : <p>{l('chooseHint')}</p>}
            {alert}
            {firstRun && addButton}
          </div>
          <footer>
            <span>{l('ready')}</span> {l('format')}
          </footer>
        </main>
      ) : (
        <main data-catalog="">
          <nav aria-label={l('library')}>
            <div data-sources="">
              <button data-everything="" onClick={() => setFilter({})} aria-pressed={!filter.map && !filter.folder}>
                <StudioIcon name="stack" size={18} />
                {l('allDemos')}
                <small>{list.length}</small>
              </button>
              {counts.length > 0 && (
                <>
                  <h2>{l('mapFilter')}</h2>
                  {counts.map(([name, count]) => (
                    <button
                      key={name}
                      title={name}
                      onClick={() => setFilter(filter.map === name ? {} : { map: name })}
                      aria-pressed={filter.map === name}
                    >
                      <span data-thumbnail="">
                        <Thumbnail path={thumbnails.get(name)} />
                      </span>
                      <span className="truncate">{mapTitle(name)}</span>
                      <small>{count}</small>
                    </button>
                  ))}
                </>
              )}
              {sources}
            </div>
            {addButton}
          </nav>
          {library}
        </main>
      )}
    </div>
  );
}
