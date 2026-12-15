import React, { useMemo, useState } from 'react';
import { formatTime, parseTime, type Cut, type Timeline } from 'csdm/common/pov';
import { EventNotice } from './event-feed';
import { Replay } from './replay';
import { clearSelection, roundResult, eventAction, isWorldEvent, forPlayer, type Item } from './replay-model';
import { usePovLabel } from './use-pov-label';

import { StudioDialog, StudioIcon } from './studio-controls';

type Props = {
  busy: boolean;
  onRoundChange: (index: number) => void;
  timeline: Timeline;
  defaultPlayer: string;
  cut: Cut;
  clipJump?: { tick: number };
  setCut: (cut: Cut) => void;
  children: React.ReactNode;
};

export function EventTimeline({
  timeline,
  defaultPlayer,
  cut,
  clipJump,
  setCut,
  busy,
  children,
  onRoundChange,
}: Props) {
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
  const [previousClipJump, setPreviousClipJump] = useState(clipJump);
  if (clipJump !== previousClipJump) {
    setPreviousClipJump(clipJump);
    setJump(clipJump);
    setError('');
  }
  // The map shows both teams. The ruler and the clip picker share the POV filter.
  const entries = useMemo(() => events.map((e, index) => ({ ...e, index: String(index) })), [events]);
  const items = useMemo(
    () => entries.filter((e) => all || forPlayer(e, cut.player) || e.assister === cut.player),
    [entries, all, cut.player],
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
  const inEvent = options.find((k) => k.index === first);
  const outEvent = options.find((k) => k.index === last);
  const range =
    inEvent && outEvent && inEvent.tick <= outEvent.tick && lead && tail && +lead >= 0 && +tail >= 0
      ? { start: inEvent.tick - Math.round(Number(lead) * rate), end: outEvent.tick + Math.round(Number(tail) * rate) }
      : undefined;
  const apply = () => {
    if (!range) {
      setError(l('notReady'));
      return;
    }
    change(range.start, range.end);
  };
  function boundary(edge: 'start' | 'end', mark: () => void) {
    const value = cut[edge];
    const commit = (field: HTMLInputElement, enter = false) => {
      // Enter revisits a marker. Merely tabbing through unchanged fields must not seek.
      if (!enter && field.value === field.defaultValue) return;
      const input = field.value.trim();
      field.value = field.defaultValue;
      const v = ticks ? (/^\d+$/.test(input) ? Number(input) : Number.NaN) : parseTime(input, rate);
      if (!Number.isSafeInteger(v) || v < 0 || v > total) {
        setError(l('invalid'));
        return;
      }
      setError('');
      if (v !== value) setCut({ ...cut, [edge]: v });
      if (enter || v !== value) setJump({ tick: v });
    };
    const name = l(edge === 'start' ? 'in' : 'out');
    return (
      <div data-boundary={edge} role="group" aria-label={name}>
        <button
          onClick={mark}
          data-tip={l(edge === 'start' ? 'markStart' : 'markEnd')}
          data-key={edge === 'start' ? 'I' : 'O'}
          aria-label={l(edge === 'start' ? 'markStart' : 'markEnd')}
          aria-keyshortcuts={edge === 'start' ? 'I' : 'O'}
        >
          <StudioIcon name={edge} size={16} />
          <span>{name}</span>
        </button>
        <input
          className="pov-field"
          key={String(ticks) + value}
          aria-label={name + ' ' + l(ticks ? 'tick' : 'time')}
          data-tip={formatTime(value, rate) + ' · ' + value + ' ' + l('tick')}
          inputMode={ticks ? 'numeric' : 'text'}
          defaultValue={ticks ? String(value) : formatTime(value, rate)}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
            e.preventDefault();
            const field = e.currentTarget;
            if (e.key === 'Enter') commit(field, true);
            else field.value = field.defaultValue;
            field.blur();
          }}
          onBlur={(e) => commit(e.currentTarget)}
        />
      </div>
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
        onRoundChange={onRoundChange}
        cut={cut}
        timeline={timeline}
        defaultPlayer={defaultPlayer}
        entries={entries}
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
      >
        {(mark, preview) => (
          <div data-cut="">
            <select
              className="pov-field"
              data-tip={l('switchUnits')}
              aria-label={l('switchUnits')}
              value={ticks ? 'ticks' : 'time'}
              onChange={(e) => setTicks(e.target.value === 'ticks')}
            >
              <option value="time">{l('time')}</option>
              <option value="ticks">{l('tick')}</option>
            </select>
            {boundary('start', () => mark('start'))}
            {boundary('end', () => mark('end'))}
            <span className="pov-duration" data-empty={!cut.start && !cut.end} data-tip={l('length')}>
              <StudioIcon name="clock" size={15} />
              {!cut.start && !cut.end ? (
                l('noSelection')
              ) : cut.end <= cut.start ? (
                l('needEnd')
              ) : (
                <>{Math.max(0, (cut.end - cut.start) / rate).toFixed(3)} s</>
              )}
            </span>
            {preview}
            <button
              type="button"
              disabled={!cut.start && !cut.end}
              aria-label={l('clearRange')}
              data-reset-cut=""
              onClick={() => {
                setCut(clearSelection(cut));
                setError('');
              }}
              data-tip={l('clearRange')}
            >
              <StudioIcon name="undo" size={16} />
            </button>
            {children}
          </div>
        )}
      </Replay>
      {!picking && issue}
      {picking && (
        <StudioDialog icon="clip" title={l('moreEvents')} close={closePicker}>
          <form
            data-picker=""
            onChange={() => setError('')}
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
                  <option key={r.number} value={r.number} data-result={roundResult(r, defaultPlayer)}>
                    {l('roundPrefix')} {r.number} {l('round')}
                  </option>
                ))}
              </select>
              <select aria-label={l('actions')} className="pov-field flex-1" value={String(all)} onChange={toggle}>
                <option value="false">
                  <StudioIcon name="person" size={16} />
                  {l('playerOnly')}
                </option>
                <option value="true">
                  <StudioIcon name="people" size={16} />
                  {l('all')}
                </option>
              </select>
              <span>
                {options.length} {l('eventCount')}
              </span>
            </div>
            {(['first', 'last'] as const).map((edge) => {
              const active = edge === 'first' ? inEvent : outEvent;
              return (
                <label key={edge}>
                  {l(edge)}
                  <span data-event-select="">
                    {active ? (
                      <>
                        <time>{formatTime(active.tick, rate)}</time>
                        <EventNotice event={active} player={cut.player} />
                      </>
                    ) : (
                      <span>{l('selectEvent')}</span>
                    )}
                    <StudioIcon name="down" size={15} />
                    <select
                      aria-label={l(edge)}
                      className="pov-field flex-1"
                      value={edge === 'first' ? first : last}
                      onChange={(e) => {
                        const value = e.target.value;
                        if (edge === 'first') {
                          setFirst(value);
                          if (!value || !outEvent || Number(value) > Number(last)) setLast(value);
                        } else setLast(value);
                      }}
                    >
                      <option value="">{l('selectEvent')}</option>
                      {options.map((k) => (
                        <option key={k.index} value={k.index} aria-label={describe(k)}>
                          <time>{formatTime(k.tick, rate)}</time>
                          <EventNotice event={k} player={cut.player} />
                        </option>
                      ))}
                    </select>
                  </span>
                </label>
              );
            })}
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
            <div data-picker-apply="" className="flex items-center justify-between gap-12">
              <span data-tip={l('rangePreview')}>
                {range &&
                  (range.start < 0 || range.end > total || range.start >= range.end ? (
                    <small>{l('invalid')}</small>
                  ) : (
                    <time>
                      {formatTime(range.start, rate)} – {formatTime(range.end, rate)}
                    </time>
                  ))}
              </span>
              <button type="submit" className="pov-primary">
                <StudioIcon name="check" size={16} />
                {l('apply')}
              </button>
            </div>
          </form>
        </StudioDialog>
      )}
    </section>
  );
}
