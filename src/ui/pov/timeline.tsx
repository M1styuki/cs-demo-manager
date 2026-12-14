import React, { useMemo, useState } from 'react';
import { formatTime, parseTime, type Cut, type Timeline } from 'csdm/common/pov';
import { Replay } from './replay';
import { eventAction, isWorldEvent, forPlayer, type Item } from './replay-model';
import { usePovLabel } from './use-pov-label';

import { StudioDialog, StudioIcon } from './studio-controls';

type Props = {
  busy: boolean;
  timeline: Timeline;
  cut: Cut;
  setCut: (cut: Cut) => void;
  children: React.ReactNode;
};

export function EventTimeline({ timeline, cut, setCut, busy, children }: Props) {
  const [picking, setPicking] = useState(false);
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
  const describe = (e: Item) => {
    const time = formatTime(e.tick, rate);
    if (e.kind === 'kill')
      return [time, isWorldEvent(e) ? l('world') : e.name || '—', '→', e.victimName || '—'].join('  ');
    return [time, e.name, eventAction(e, l)].filter(Boolean).join('  ');
  };
  const change = (start: number, end: number) => {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > total || end <= start) {
      setError(l('invalid'));
      return;
    }
    setError('');
    setCut({ ...cut, start, end });
    setJump({ tick: start });
    setPicking(false);
  };
  const apply = () => {
    const a = options.find((k) => k.index === first);
    const b = options.find((k) => k.index === last);
    if (!a || !b || a.tick > b.tick || !lead || !tail || +lead < 0 || +tail < 0) {
      setError(l('notReady'));
      return;
    }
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
    const name = l(edge === 'start' ? 'in' : 'out');
    return (
      <label data-boundary={edge}>
        <strong>{name}</strong>
        <input
          className="pov-field"
          key={String(ticks) + value}
          aria-label={name + ' ' + l(ticks ? 'tick' : 'time')}
          title={formatTime(value, rate) + ' · ' + value + ' ' + l('tick')}
          inputMode={ticks ? 'numeric' : 'text'}
          defaultValue={ticks ? String(value) : formatTime(value, rate)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.value = e.currentTarget.defaultValue;
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const input = e.target.value.trim();
            const tick = ticks && /^\d+$/.test(input) ? Number(input) : ticks ? Number.NaN : parseTime(input, rate);
            e.target.value = e.target.defaultValue;
            commit(tick);
          }}
        />
      </label>
    );
  }
  const toggle = () => {
    setAll(!all);
    setFirst('');
    setLast('');
  };
  const issue = error && (
    <div role="alert">
      {error}
      <button type="button" onClick={() => setError('')} aria-label={l('close')}>
        <StudioIcon name="close" />
      </button>
    </div>
  );
  const closePicker = () => {
    setPicking(false);
    setError('');
  };
  return (
    <section className="pov-editor">
      <Replay
        busy={busy || picking}
        cut={cut}
        timeline={timeline}
        items={items}
        all={all}
        toggle={toggle}
        pick={(event, number) => {
          setRound(number === undefined || !event ? '' : String(number));
          setFirst(event?.index ?? '');
          setLast(event?.index ?? '');
          setError('');
          setPicking(true);
        }}
        jump={jump}
        setCut={(value) => {
          setError('');
          setCut(value);
        }}
      />
      <div data-cut="">
        <select
          className="pov-field"
          title={l('switchUnits')}
          aria-label={l('switchUnits')}
          value={ticks ? 'ticks' : 'time'}
          onChange={(e) => setTicks(e.target.value === 'ticks')}
        >
          <option value="time">{l('time')}</option>
          <option value="ticks">{l('tick')}</option>
        </select>
        {boundary('start')}
        {boundary('end')}
        <span className="pov-duration" data-empty={!cut.start && !cut.end}>
          {!cut.start && !cut.end ? (
            l('noSelection')
          ) : cut.end <= cut.start ? (
            l('needEnd')
          ) : (
            <>
              <span>{l('length')}</span>
              {Math.max(0, (cut.end - cut.start) / rate).toFixed(3)} s
            </>
          )}
        </span>
        {(cut.start > 0 || cut.end > 0) && (
          <button
            type="button"
            data-reset-cut=""
            onClick={() => {
              setCut({ ...cut, start: 0, end: 0 });
              setError('');
            }}
            title={l('clearRange')}
          >
            {l('clearRange')}
          </button>
        )}
        {children}
      </div>
      {!picking && issue}
      {picking && (
        <StudioDialog title={l('moreEvents')} close={closePicker}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            <div className="flex items-center gap-12">
              <select
                className="pov-field flex-1"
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
                    {l('roundPrefix')} {r.number} {l('round')}
                  </option>
                ))}
              </select>
              <select aria-label={l('actions')} className="pov-field flex-1" value={String(all)} onChange={toggle}>
                <option value="false">{l('playerOnly')}</option>
                <option value="true">{l('all')}</option>
              </select>
              <span>
                {options.length} {l('eventCount')}
              </span>
            </div>
            {(['first', 'last'] as const).map((edge) => (
              <label key={edge}>
                {l(edge)}
                <select
                  className="pov-field flex-1"
                  value={edge === 'first' ? first : last}
                  onChange={(e) => {
                    if (edge === 'first') setFirst(e.target.value);
                    setLast(e.target.value);
                  }}
                >
                  <option value="">{l('selectEvent')}</option>
                  {options.map((k) => (
                    <option key={k.index} value={k.index}>
                      {describe(k)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <div className="flex items-center gap-16">
              <label className="min-w-0 flex-1">
                {l('before')}
                <input
                  className="pov-field flex-1"
                  type="number"
                  step="any"
                  min={0}
                  value={lead}
                  onChange={(e) => setLead(e.target.value)}
                />
              </label>
              <label className="min-w-0 flex-1">
                {l('after')}
                <input
                  className="pov-field flex-1"
                  type="number"
                  step="any"
                  min={0}
                  value={tail}
                  onChange={(e) => setTail(e.target.value)}
                />
              </label>
            </div>
            {issue}
            <button type="submit" className="pov-primary">
              {l('apply')}
            </button>
          </form>
        </StudioDialog>
      )}
    </section>
  );
}
