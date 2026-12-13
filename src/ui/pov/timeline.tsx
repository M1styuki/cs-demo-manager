import { clsx } from 'clsx';
import React, { useRef, useState } from 'react';
import { formatTime, parseTime, type Cut, type Timeline } from 'csdm/common/pov';
import { usePovLabel } from './use-pov-label';

export const fieldClassName =
  'pov-field min-w-0 rounded-4 border border-gray-300 bg-gray-50 px-8 py-4 text-gray-900 focus:border-blue-500';
export const buttonClassName =
  'pov-button cursor-pointer rounded-4 border border-gray-300 bg-gray-75 px-12 py-8 text-body-strong hover:bg-gray-200 disabled:cursor-default disabled:opacity-50';
export const primaryClassName =
  'pov-primary cursor-pointer rounded-4 bg-blue-600 px-16 py-8 text-body-strong text-white hover:bg-blue-700 disabled:cursor-default disabled:opacity-50';

type Props = { timeline: Timeline; cut: Cut; setCut: (cut: Cut) => void };

export function EventTimeline({ timeline, cut, setCut }: Props) {
  const l = usePovLabel();
  const { tickrate: rate, tickCount: total, rounds, kills } = timeline;
  const [ticks, setTicks] = useState(false);
  const [all, setAll] = useState(false);
  const [zoom, setZoom] = useState<[number, number]>();
  const [round, setRound] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [lead, setLead] = useState('');
  const [tail, setTail] = useState('');
  const [error, setError] = useState('');
  const anchor = useRef<number | null>(null);
  const [lo, hi] = zoom ?? [0, total];
  const percent = (tick: number) => ((tick - lo) / (hi - lo)) * 100 + '%';
  const items = kills
    .map((kill, index) => ({ ...kill, index: String(index) }))
    .filter((k) => all || k.killerSteamId === cut.player || k.victimSteamId === cut.player);
  const options = items.filter((k) => round === '' || k.roundNumber === Number(round));
  const describe = (event: Timeline['kills'][number]) =>
    'R' +
    event.roundNumber +
    ' · ' +
    formatTime(event.tick, rate) +
    ' · ' +
    event.killerName +
    ' → ' +
    event.victimName;
  const handleTick = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return Math.max(lo, Math.min(hi, Math.round(lo + ((event.clientX - box.left) * (hi - lo)) / box.width)));
  };
  const change = (start: number, end: number) => {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > total || end <= start) {
      setError(l('invalid'));
      return;
    }
    setError('');
    setCut({ ...cut, start, end });
  };
  const apply = () => {
    const a = options.find((k) => k.index === first);
    const b = options.find((k) => k.index === last);
    if (!a || !b || a.tick > b.tick || !lead || !tail || +lead < 0 || +tail < 0) {
      setError(l('notReady'));
      return;
    }
    setZoom(undefined);
    change(a.tick - Math.round(Number(lead) * rate), b.tick + Math.round(Number(tail) * rate));
  };
  function boundary(edge: 'start' | 'end') {
    const value = cut[edge];
    const commit = (v: number) => {
      if (!Number.isSafeInteger(v) || v < 0 || v > total) {
        setError(l('invalid'));
        return;
      }
      setError('');
      setCut({ ...cut, [edge]: v });
    };
    return (
      <div className="flex min-w-0 flex-1 items-center gap-8">
        <strong>{l(edge === 'start' ? 'in' : 'out')}</strong>
        {ticks ? (
          <input
            className={clsx(fieldClassName, 'flex-1 tabular-nums')}
            aria-label={edge + ' ' + l('tick')}
            title="Tick"
            type="number"
            min={0}
            max={total}
            value={value}
            onChange={(e) => {
              setError('');
              setCut({ ...cut, [edge]: Number(e.target.value) });
            }}
          />
        ) : (
          <input
            key={value}
            className={clsx(fieldClassName, 'flex-1 tabular-nums')}
            aria-label={edge + ' ' + l('time')}
            defaultValue={formatTime(value, rate)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
            onBlur={(e) => {
              const tick = parseTime(e.target.value, rate);
              e.target.value = formatTime(value, rate);
              commit(tick);
            }}
          />
        )}
      </div>
    );
  }
  return (
    <section className="pov-editor flex flex-col gap-12 rounded-8 border border-gray-300 bg-gray-75 p-16">
      <div className="flex flex-wrap items-center gap-12">
        <h2>{l('timeline')}</h2>
        <label className="flex items-center gap-4">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => {
              setAll(e.target.checked);
              setFirst('');
              setLast('');
            }}
          />
          {l('all')}
        </label>
        <span className="text-green-600">● {l('kills')}</span>
        <span className="text-red-600">◆ {l('deaths')}</span>
        <button
          type="button"
          className={clsx(buttonClassName, 'ml-auto')}
          disabled={!zoom && !(cut.end > cut.start && cut.start >= 0 && cut.end <= total)}
          onClick={() => {
            if (zoom) setZoom(undefined);
            else {
              const pad = Math.max(rate * 2, Math.round((cut.end - cut.start) / 2));
              setZoom([Math.max(0, cut.start - pad), Math.min(total, cut.end + pad)]);
            }
          }}
        >
          {l(zoom ? 'reset' : 'zoom')}
        </button>
      </div>
      <div className="relative mx-8 flex h-24 justify-between text-caption text-gray-700 tabular-nums">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i}>{formatTime(lo + ((hi - lo) * i) / 4, rate)}</span>
        ))}
      </div>
      <div
        role="group"
        aria-label={l('timeline')}
        className="pov-track relative mx-8 h-48 cursor-crosshair touch-none rounded-4 border border-gray-300 bg-gray-100 select-none"
        onPointerDown={(e) => {
          if (e.button !== 0 || e.currentTarget.closest('fieldset')?.disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          const tick = handleTick(e);
          const near = ((hi - lo) * 9) / e.currentTarget.clientWidth;
          const handle = (e.target as HTMLElement).dataset.edge;
          anchor.current =
            handle === 'start'
              ? cut.end
              : handle === 'end'
                ? cut.start
                : Math.abs(tick - cut.start) <= near
                  ? cut.end
                  : Math.abs(tick - cut.end) <= near
                    ? cut.start
                    : tick;
        }}
        onPointerMove={(e) => {
          if (anchor.current === null || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const tick = handleTick(e);
          if (tick !== anchor.current) change(Math.min(anchor.current, tick), Math.max(anchor.current, tick));
        }}
        onLostPointerCapture={() => {
          anchor.current = null;
        }}
      >
        {rounds
          .filter((r) => r.startTick >= lo && r.startTick <= hi)
          .map((r) => (
            <span
              key={r.number}
              style={{ left: percent(r.startTick) }}
              className="absolute inset-y-0 border-l border-gray-400 pl-4 text-caption text-gray-600"
            >
              {r.number}
            </span>
          ))}
        {items
          .filter((k) => k.tick >= lo && k.tick <= hi)
          .map((k) => (
            <span
              key={k.index}
              title={describe(k)}
              style={{ left: percent(k.tick) }}
              className={
                'absolute -translate-x-1/2 text-caption ' +
                (k.victimSteamId === cut.player ? 'bottom-0 text-red-600' : 'bottom-12 text-green-600')
              }
            >
              {k.victimSteamId === cut.player ? '◆' : '●'}
            </span>
          ))}
        {cut.end > lo && cut.start < hi && cut.end > cut.start && (
          <span
            className="pointer-events-none absolute inset-y-0 bg-blue-500/20"
            style={{
              left: percent(Math.max(lo, cut.start)),
              right: 100 - ((Math.min(hi, cut.end) - lo) / (hi - lo)) * 100 + '%',
            }}
          />
        )}
        {(['start', 'end'] as const)
          .filter((edge) => cut[edge] >= lo && cut[edge] <= hi)
          .map((edge) => (
            <span
              key={edge}
              data-edge={edge}
              className="absolute inset-y-0 w-8 -translate-x-1/2 cursor-ew-resize rounded-4 border border-blue-600 bg-blue-500"
              style={{ left: percent(cut[edge]) }}
            />
          ))}
      </div>
      <div className="flex items-center gap-12 text-caption text-gray-700">
        <span>{l('hint')}</span>
        <button type="button" className="pov-link ml-auto" onClick={() => setTicks(!ticks)}>
          {l(ticks ? 'clockMode' : 'tickMode')}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-12">
        {boundary('start')}
        {boundary('end')}
        <span className="pov-duration">
          {l('length')} {Math.max(0, (cut.end - cut.start) / rate).toFixed(3)} s
        </span>
      </div>
      <details>
        <summary className="cursor-pointer text-body-strong">
          {l('events')} · {options.length}
        </summary>
        <div className="mt-12 flex flex-col gap-8">
          <div className="flex items-center gap-8">
            <select
              className={fieldClassName}
              aria-label={l('round')}
              value={round}
              onChange={(e) => {
                setRound(e.target.value);
                setFirst('');
                setLast('');
              }}
            >
              <option value="">{l('rounds')}</option>
              {rounds.map((r) => (
                <option key={r.number} value={r.number}>
                  {l('round')} {r.number}
                </option>
              ))}
            </select>
            {[true, false].map((start) => (
              <select
                key={String(start)}
                className={clsx(fieldClassName, 'flex-1')}
                aria-label={l(start ? 'first' : 'last')}
                value={start ? first : last}
                onChange={(e) => {
                  if (start) {
                    setFirst(e.target.value);
                    setLast(e.target.value);
                  } else setLast(e.target.value);
                }}
              >
                <option value="">{l(start ? 'first' : 'last')}</option>
                {options.map((k) => (
                  <option key={k.index} value={k.index}>
                    {describe(k)}
                  </option>
                ))}
              </select>
            ))}
          </div>
          <div className="flex items-center gap-8">
            <span>{l('before')}</span>
            <input
              className={clsx(fieldClassName, 'flex-1')}
              aria-label={l('before')}
              type="number"
              step="any"
              min={0}
              value={lead}
              onChange={(e) => setLead(e.target.value)}
            />
            <span>{l('after')}</span>
            <input
              className={clsx(fieldClassName, 'flex-1')}
              aria-label={l('after')}
              type="number"
              step="any"
              min={0}
              value={tail}
              onChange={(e) => setTail(e.target.value)}
            />
            <button type="button" className={buttonClassName} onClick={apply}>
              {l('apply')}
            </button>
          </div>
        </div>
      </details>
      {error && (
        <span role="alert" className="text-red-600">
          {error}
        </span>
      )}
    </section>
  );
}
