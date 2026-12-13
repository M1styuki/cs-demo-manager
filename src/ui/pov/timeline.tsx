import { clsx } from 'clsx';
import React, { useMemo, useState } from 'react';
import { formatTime, parseTime, type Cut, type Timeline } from 'csdm/common/pov';
import { Replay } from './replay';
import { describeEvent, forPlayer, type Item } from './replay-model';
import { usePovLabel } from './use-pov-label';

export const fieldClassName =
  'pov-field min-w-0 rounded-4 border border-gray-300 bg-gray-50 px-8 py-4 text-gray-900 focus:border-blue-500';
export const buttonClassName =
  'pov-button cursor-pointer rounded-4 border border-gray-300 bg-gray-75 px-12 py-8 text-body-strong hover:bg-gray-200 disabled:cursor-default disabled:opacity-50';
export const primaryClassName =
  'pov-primary cursor-pointer rounded-4 bg-blue-600 px-16 py-8 text-body-strong text-white hover:bg-blue-700 disabled:cursor-default disabled:opacity-50';

type Props = { busy: boolean; timeline: Timeline; cut: Cut; setCut: (cut: Cut) => void };

export function EventTimeline({ timeline, cut, setCut, busy }: Props) {
  const l = usePovLabel();
  const { tickrate: rate, tickCount: total, rounds, events } = timeline;
  const [ticks, setTicks] = useState(false);
  const [all, setAll] = useState(false);
  const [jump, setJump] = useState<{ tick: number }>();
  const [round, setRound] = useState('');
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [lead, setLead] = useState('');
  const [tail, setTail] = useState('');
  const [error, setError] = useState('');
  const items = useMemo(
    () => events.map((e, index) => ({ ...e, index: String(index) })).filter((e) => all || forPlayer(e, cut.player)),
    [events, all, cut.player],
  );
  const options = items.filter((k) => round === '' || k.roundNumber === Number(round));
  const describe = (e: Item) => describeEvent(e, rate, l);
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
    setJump({ tick: a.tick });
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
      if (v === value) return;
      setCut({ ...cut, [edge]: v });
      setJump({ tick: v });
    };
    return (
      <div className="flex min-w-0 flex-1 items-center gap-8">
        <strong>{l(edge === 'start' ? 'in' : 'out')}</strong>
        {ticks ? (
          <input
            className={clsx(fieldClassName, 'flex-1 tabular-nums')}
            aria-label={edge + ' ' + l('tick')}
            title="Tick"
            onBlur={() => {
              if (value >= 0 && value <= total) setJump({ tick: value });
            }}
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
      <Replay
        busy={busy}
        cut={cut}
        timeline={timeline}
        items={items}
        all={all}
        toggle={() => {
          setAll(!all);
          setFirst('');
          setLast('');
        }}
        jump={jump}
        setCut={(value) => {
          setError('');
          setCut(value);
        }}
      />
      <div className="flex flex-wrap items-center gap-12">
        <button type="button" className="pov-link" onClick={() => setTicks(!ticks)}>
          {l(ticks ? 'clockMode' : 'tickMode')}
        </button>
        {boundary('start')}
        {boundary('end')}
        <span className="pov-duration">
          {l('length')} {Math.max(0, (cut.end - cut.start) / rate).toFixed(3)} s
        </span>
      </div>
      <details>
        <summary className="cursor-pointer text-body-strong">
          {l('moreEvents')} · {options.length}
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
