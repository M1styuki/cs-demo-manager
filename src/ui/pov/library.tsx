import React, { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RendererClientMessageName as Message } from 'csdm/server/messages/renderer-client-message-name';
import {
  formatTime,
  POV_APP_NAME,
  type LibraryDemo,
  type LibraryRequest,
  type LibraryResult,
  type RecordingSession,
} from 'csdm/common/pov';
import type { Demo } from 'csdm/common/types/demo';
import { Game } from 'csdm/common/types/counter-strike';
import { Status } from 'csdm/common/types/status';
import { useWebSocketClient } from 'csdm/ui/hooks/use-web-socket-client';
import { deleteDemosSuccess } from 'csdm/ui/demos/demos-actions';
import { LibraryConfirmation } from './library-actions';
import { useFetchDemos } from 'csdm/ui/demos/use-fetch-demos';
import { useDemosState } from 'csdm/ui/demos/use-demos-state';
import { useFolders } from 'csdm/ui/settings/folders/use-folders';
import { useAddFolder } from 'csdm/ui/settings/folders/use-add-folder';
import { useUpdateSettings } from 'csdm/ui/settings/use-update-settings';
import { folderRemoved } from 'csdm/ui/settings/folders/folder-actions';
import { useDispatch } from 'csdm/ui/store/use-dispatch';
import { useSelector } from 'csdm/ui/store/use-selector';
import { StudioHints, StudioIcon } from './studio-controls';
import { assetUrl } from './asset-url';
import { PovProgress } from './progress';
import { FilmStrip } from './film-strip';
import { Recorder, type ReplayDraft } from './recorder';
import { useWindowTitle } from 'csdm/ui/title-bar/title-bar';
import takeMark from 'csdm/ui/icons/take.svg?url';
import { usePovLabel } from './use-pov-label';

import {
  mapTitle,
  folderName,
  demoLength,
  demoDate,
  orderOptions,
  libraryMatches,
  type LibraryOrder,
  type LibraryFilter,
} from './library-model';

function libraryDemo({ filePath, checksum }: Demo): LibraryDemo {
  return { filePath, checksum };
}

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
  const [target, setTarget] = useState<LibraryDemo>();
  const [request, setRequest] = useState<LibraryRequest>();
  const [notice, setNotice] = useState('');
  const [incomplete, setIncomplete] = useState(false);
  const menuId = React.useId();
  const actions = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(setNotice, 3200, '');
    return () => window.clearTimeout(timer);
  }, [notice]);
  const maps = useSelector((s) => s.maps.entities);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [openingFailed, setOpeningFailed] = useState(false);
  const [selected, setSelected] = useState<{ file: string; session: RecordingSession }>();
  const [last, setLast] = useState<{
    draft: ReplayDraft;
    duration: Pick<RecordingSession['timeline'], 'checksum' | 'tickCount' | 'tickrate'>;
  }>();
  const [ready, setReady] = useState(false);
  const recovered = useRef(false);
  const scanning = useRef(false);
  const rescan = useRef(false);
  const list = useMemo(() => {
    // Display the parsed duration immediately on return, before the next directory scan.
    if (!last) return entities;
    const { checksum, tickCount, tickrate } = last.duration;
    return entities.map((demo) => (demo.checksum === checksum ? { ...demo, tickCount, tickrate } : demo));
  }, [entities, last]);
  const [filter, setFilter] = useState<LibraryFilter>({});
  const [order, setOrder] = useState<LibraryOrder>('latestFirst');
  const [grid, setGrid] = useState(true);
  const search = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLDivElement>(null);
  const sourcesPanel = useRef<HTMLDivElement>(null);
  const location = useRef<{ view: string; top: number; nav: number; path: string } | null>(null);
  const view = JSON.stringify([filter, query, order, grid]);
  useLayoutEffect(() => {
    const restore = location.current;
    if (loading || selected || !restore || !files.current) return;
    location.current = null;
    if (restore.view !== view) return;
    files.current.scrollTop = restore.top;
    if (sourcesPanel.current) sourcesPanel.current.scrollTop = restore.nav;
    const entries = files.current.querySelectorAll<HTMLButtonElement>('[data-open-demo]');
    for (const entry of entries) {
      if (entry.dataset.openDemo === restore.path) {
        entry.focus({ preventScroll: true });
        break;
      }
    }
  }, [selected, loading, view]);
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
  const locked = busy || !ready || !!loading || !!request;
  const refresh = async () => {
    if (scanning.current || locked) return;
    scanning.current = true;
    try {
      await scan({
        games: [Game.CS2],
        readOnlyScan: true,
        types: [],
        tagIds: [],
        sources: [],
        startDate: undefined,
        endDate: undefined,
      });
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
    if (!locked && (status === Status.Idle || rescan.current)) {
      rescan.current = false;
      void refreshFromEffect();
    }
  }, [status, locked]);
  useEffect(() => {
    if (locked || status === Status.Loading || !folders.length) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshFromEffect();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [locked, status, folders]);
  useEffect(() => {
    if (request || selected) return;
    const find = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && search.current) {
        event.preventDefault();
        search.current.focus();
        search.current.select();
      }
    };
    window.addEventListener('keydown', find);
    return () => window.removeEventListener('keydown', find);
  }, [selected, request]);
  const remove = async (folder: string) => {
    await update({ folders: folders.filter((f) => f.path !== folder) }, { preserveSourceArray: true });
    dispatch(folderRemoved(folder));
    if (filter.folder === folder || folders.length === 1) setFilter({});
    if (folders.length === 1) {
      location.current = null;
      setLast(undefined);
      setQuery('');
    }
  };
  const open = async (demo: Demo) => {
    if (locked) return;
    location.current = {
      view,
      top: files.current?.scrollTop ?? 0,
      nav: sourcesPanel.current?.scrollTop ?? 0,
      path: demo.filePath,
    };
    setError('');
    setOpeningFailed(true);
    setLoading(demo.filePath);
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
  const manage = (action: LibraryRequest) => {
    if (locked || scanningNow) return;
    actions.current?.hidePopover();
    setNotice('');
    setIncomplete(false);
    setRequest(action);
    setTarget(undefined);
  };
  const complete = (result: LibraryResult) => {
    if (!request) return;
    const deleting = request.op === 'delete';
    rescan.current = true;
    location.current = null;
    if (result.closed || request.op === 'clear-all' || request.demo.checksum === last?.duration.checksum) {
      setLast(undefined);
    }
    setRequest(undefined);
    setError('');
    if (result.incomplete) {
      setIncomplete(true);
      return;
    }
    if (deleting) {
      dispatch(deleteDemosSuccess([request.demo.filePath]));
      setQuery('');
    }
    setNotice(l(deleting ? 'deletedDemo' : 'cacheCleared'));
  };
  const heading = filter.map ? mapTitle(filter.map) : filter.folder ? folderName(filter.folder) : l('allDemos');
  const filename = selected?.file.split(/[\\/]/).pop();
  useWindowTitle(filename ?? (firstRun || loading ? '' : heading));
  if (selected) {
    return (
      <div className="pov-shell">
        <StudioHints />
        <Recorder
          session={selected.session}
          file={selected.file}
          onBusy={setBusy}
          draft={last?.draft}
          onHome={(draft) => {
            const { checksum, tickCount, tickrate } = selected.session.timeline;
            setLast({ draft, duration: { checksum, tickCount, tickrate } });
            setSelected(undefined);
          }}
        />
      </div>
    );
  }
  const feedback = incomplete ? (
    <div role="alert" data-maintenance-status="">
      <span>{l('partialCleanup')}</span>
      <button onClick={() => setIncomplete(false)} aria-label={l('close')}>
        <StudioIcon name="close" size={16} />
      </button>
    </div>
  ) : (
    notice && (
      <div role="status" data-maintenance-status="">
        <StudioIcon name="check" size={16} />
        {notice}
      </div>
    )
  );
  const resetLibrary = (
    <button
      className="pov-refresh"
      data-clear-library=""
      data-tip={l('wipeAll')}
      aria-label={l('wipeAll')}
      disabled={locked || scanningNow}
      onClick={() => manage({ op: 'clear-all', demos: list.map(libraryDemo) })}
    >
      <StudioIcon name="clear" size={17} />
    </button>
  );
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
        <summary>
          <StudioIcon name="down" size={14} />
          {l('details')}
        </summary>
        <span data-details="">{error}</span>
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
            data-tip={path}
          >
            <StudioIcon name="folder" size={17} />
            <span className="truncate">{folderName(path)}</span>
          </button>
          <button
            disabled={locked || scanningNow}
            data-tip={l('removeFolder')}
            aria-label={l('removeFolder') + ' · ' + path}
            onClick={() => remove(path)}
          >
            <StudioIcon name="close" size={14} />
          </button>
        </div>
      ))}
    </div>
  );
  const toolbar = (
    <header data-library-tools="" className="drag">
      <h1 className="flex min-w-0 items-center gap-12">
        <span className="truncate" data-tip={filter.folder ?? filter.map}>
          {heading}
        </span>
        <span className="pov-count">{visible.length}</span>
      </h1>
      <div data-browse-tools="" className="flex items-center gap-12">
        <label className="relative flex min-w-0 items-center" data-tip={l('sortBy')}>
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
      </div>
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
      {resetLibrary}
    </header>
  );
  const library = (
    <section data-browser="" aria-label={l('library')}>
      {toolbar}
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
      {feedback}
      <div className="pov-files" ref={files} key={view} data-grid-view={grid} data-few={visible.length <= 2}>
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
        {!grid && visible.length > 0 && (
          <div data-file-head="" aria-hidden="true">
            <span>{l('fileName')}</span>
            <span>{l('mapFilter')}</span>
            <span>{l('dateLabel')}</span>
            <span>{l('durationLabel')}</span>
          </div>
        )}
        {visible.map((d) => {
          const filename = d.filePath.split(/[\\/]/).pop() || d.filePath;
          const duration = demoLength(d);
          const date = demoDate(d.date);
          const map = mapTitle(d.mapName);
          const title = [map, date, filename].filter(Boolean).join(' · ');
          return (
            <div data-demo-entry="" key={d.filePath}>
              <button
                data-open-demo={d.filePath}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.currentTarget.parentElement?.querySelector<HTMLButtonElement>('[data-file-more]')?.click();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Delete' && !e.repeat) {
                    e.preventDefault();
                    manage({ op: 'delete', demo: libraryDemo(d) });
                  }
                }}
                data-tip={d.filePath}
                aria-label={title + ' · ' + l('viewDemo')}
                disabled={locked}
                onClick={() => open(d)}
              >
                <span data-thumbnail="">
                  <Thumbnail key={d.mapName} path={thumbnails.get(d.mapName)} />
                </span>
                <strong className="truncate">{filename}</strong>
                <span data-demo-meta="">
                  <span data-map-title="" data-tip={d.mapName} className="truncate">
                    {map}
                  </span>
                  <time data-date="" dateTime={date ? d.date : undefined}>
                    {date || '—'}
                  </time>
                </span>
                {duration > 0 ? (
                  <time data-run-time="">{formatTime(duration, 1).slice(0, -4)}</time>
                ) : !grid ? (
                  <span data-run-time="" aria-label={l('unknownTime')}>
                    —
                  </span>
                ) : null}
                {grid && (
                  <span data-open-file="">
                    <StudioIcon name="play" size={18} />
                  </span>
                )}
              </button>
              <button
                type="button"
                data-file-more=""
                popoverTarget={menuId}
                disabled={locked || scanningNow}
                aria-label={l('demoActions') + ' · ' + title}
                data-tip={l('demoActions')}
                onClick={() => setTarget(libraryDemo(d))}
              >
                <StudioIcon name="more" size={18} />
              </button>
            </div>
          );
        })}
      </div>
      <div popover="auto" ref={actions} id={menuId} data-file-menu="" role="group" aria-label={l('demoActions')}>
        <button disabled={locked || scanningNow} onClick={() => target && manage({ op: 'clear', demo: target })}>
          <StudioIcon name="clear" size={16} />
          {l('wipeOne')}
        </button>
        <button disabled={locked || scanningNow} onClick={() => target && manage({ op: 'delete', demo: target })}>
          <StudioIcon name="trash" size={16} />
          {l('eraseDemo')}
        </button>
      </div>
    </section>
  );
  return (
    <div className="pov-shell">
      <StudioHints />
      {request && <LibraryConfirmation request={request} dismiss={() => setRequest(undefined)} complete={complete} />}
      {firstRun || loading ? (
        <main className="pov-welcome">
          <div className="pov-hero">
            <FilmStrip />

            <h1>{loading ? loading.split(/[\\/]/).pop() : l('firstRun')}</h1>
            {loading ? <PovProgress /> : <p>{l('chooseHint')}</p>}
            {alert}
            {firstRun && addButton}
            {firstRun && feedback}
          </div>
          <footer>
            <span>{l('ready')}</span> {l('format')}
            {firstRun && resetLibrary}
          </footer>
        </main>
      ) : (
        <main data-catalog="">
          <nav aria-label={l('library')}>
            <div data-brand="" className="drag">
              <img width={26} height={26} alt="" src={takeMark} />
              <strong>{POV_APP_NAME}</strong>
            </div>
            <div data-sources="" ref={sourcesPanel}>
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
                      data-tip={name}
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
