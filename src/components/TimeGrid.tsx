import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarCheck } from 'lucide-react';
import { formatGermanDay, generateTimeBlocks, makeSlotId } from '../lib/time';
import type { ConfirmedBooking, GoogleCalendarEvent, LinkOverrideState, ProposalOverlayItem, TimeGridProps } from '../lib/types';

const states = ['neutral', 'available', 'maybe', 'unavailable'] as const;
const appearance = {
  neutral: { background: 'bg-white', label: 'Neutral' },
  available: { background: 'bg-emerald-100/80', label: 'Frei' },
  maybe: { background: 'bg-amber-100/85', label: 'Eingeschränkt / Puffer' },
  unavailable: { background: 'bg-rose-100/80', label: 'Nicht verfügbar' },
};
const stripe = { backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 5px, #52525b15 5px 7px)' };
const rowHeight = 28;
const eventRanges = new WeakMap<GoogleCalendarEvent, Map<string, { start: string; end: string }>>();

interface Lane {
  id: string;
  label: string;
  slots: Set<string>;
  color?: string;
  booking?: ConfirmedBooking;
  proposal?: ProposalOverlayItem;
  participantId?: string;
  confirmed?: boolean;
  googleEvent?: GoogleCalendarEvent;
}

type Cell = { column: number; index: number };
type Stroke = { pointerId: number; anchor: Cell; current: Cell; target: LinkOverrideState | boolean };

function boundary(time: string) {
  if (time.endsWith(':00')) return 'border-zinc-200';
  if (time.endsWith(':30')) return 'border-zinc-100';
  return 'border-zinc-100/60';
}

function contiguousBlocks(ids: string[], selected: ReadonlySet<string>) {
  const blocks: { start: number; length: number }[] = [];
  ids.forEach((id, index) => {
    if (!selected.has(id)) return;
    const previous = blocks.at(-1);
    if (previous && previous.start + previous.length === index) previous.length++;
    else blocks.push({ start: index, length: 1 });
  });
  return blocks;
}

export function googleEventLocalRange(event: GoogleCalendarEvent, timezone: string) {
  if (!event.start.dateTime || !event.end.dateTime) return;
  const startDate = new Date(event.start.dateTime);
  const endDate = new Date(event.end.dateTime);
  if (!Number.isFinite(startDate.getTime()) || !Number.isFinite(endDate.getTime())) return;
  const ranges = eventRanges.get(event) ?? new Map();
  let range = ranges.get(timezone);
  if (!range) {
    const formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    range = { start: formatter.format(startDate), end: formatter.format(endDate) };
    ranges.set(timezone, range);
    eventRanges.set(event, ranges);
  }
  return range;
}

export function googleEventCoversSlot(
  event: GoogleCalendarEvent, date: string, time: string, timezone = 'Europe/Berlin',
) {
  if (event.status === 'cancelled') return false;
  if (event.start.date && event.end.date) return date >= event.start.date && date < event.end.date;
  const range = googleEventLocalRange(event, timezone);
  if (!range) return false;
  const slotStart = date + ' ' + time + ':00';
  const next = new Date(date + 'T' + time + ':00Z');
  next.setUTCMinutes(next.getUTCMinutes() + 15);
  const slotEnd = next.toISOString().slice(0, 19).replace('T', ' ');
  return slotStart < range.end && slotEnd > range.start;
}

export function TimeGrid({
  dates, dayStartTime, dayEndTime, mode, availabilitySlots, bookedSlots, bookings, googleEvents,
  participants, proposalOverlays, activeParticipantId, activeBrush, timezone, stickyTopOffset = 0, guestConfirmedBookings,
  bookingMode, onClickEmptySlotForBooking, onCommitHostBatch, onPaintHostSlot, onPaintGuestSlot,
  onToggleGuestSlot, onClickBooking, onClickGoogleEvent, onClickProposalOverlay, onRequireParticipant,
}: TimeGridProps & { timezone?: string; stickyTopOffset?: number }) {
  const guest = mode === 'guest_1to1' || mode === 'guest_shared';
  const master = mode === 'master';
  const directBooking = master && bookingMode;
  const times = useMemo(() => generateTimeBlocks(dayStartTime, dayEndTime), [dayStartTime, dayEndTime]);
  const confirmedBySlot = useMemo(() => new Map(guestConfirmedBookings?.flatMap(booking =>
    booking.slots.map(id => [id, booking.title] as const),
  )), [guestConfirmedBookings]);
  const activeParticipant = participants?.find(participant => participant.id === activeParticipantId);
  const activeSlots = useMemo(() => new Set(activeParticipant?.slots), [activeParticipant]);
  const [stroke, setStroke] = useState<Stroke | null>(null);
  const liveStroke = useRef<Stroke | null>(null);
  const pointerType = useRef('');
  const header = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);

  function isBlocked(id: string) {
    return !master && (bookedSlots?.has(id) || (guest && (confirmedBySlot.has(id) || availabilitySlots[id] === 'unavailable')));
  }

  function range({ anchor, current }: Stroke) {
    const first = Math.min(anchor.index, current.index);
    const last = Math.max(anchor.index, current.index);
    return dates.slice(Math.min(anchor.column, current.column), Math.max(anchor.column, current.column) + 1)
      .flatMap(date => times.slice(first, last + 1).map(time => makeSlotId(date, time)))
      .filter(id => !isBlocked(id));
  }

  const previewSlots = new Set(stroke ? range(stroke) : []);
  const addedGuestSlots = new Set(stroke?.target === true ? [...previewSlots].filter(id => !activeSlots.has(id)) : []);
  const columns = useMemo(() => {
    const candidates: Lane[] = [
      ...(master ? (bookings ?? []).map(booking => ({
        id: 'booking-' + booking.id, label: booking.title, slots: new Set(booking.slots), booking,
      })) : []),
      ...(master ? (proposalOverlays ?? []).map(proposal => ({
        id: 'proposal-' + proposal.id, label: proposal.label,
        slots: new Set(proposal.slots), color: proposal.color, proposal,
      })) : []),
      ...(guest ? (participants ?? []).map(participant => ({
        id: 'participant-' + participant.id, label: participant.participantName, participantId: participant.id,
        slots: new Set(participant.slots.filter(id =>
          !bookedSlots?.has(id) && !confirmedBySlot.has(id) && availabilitySlots[id] !== 'unavailable')),
        color: participant.color,
      })) : []),
      ...(guest ? (guestConfirmedBookings ?? []).map(booking => ({
        id: 'confirmed-' + booking.bookingId, label: '✓ Bestätigt: ' + booking.title,
        slots: new Set(booking.slots), confirmed: true,
      })) : []),
    ];
    return dates.map(date => {
      const ids = times.map(time => makeSlotId(date, time));
      const events: Lane[] = master ? (googleEvents ?? []).map(event => ({
        id: 'google-' + event.id, label: event.summary || 'Google-Termin', googleEvent: event,
        slots: new Set(ids.filter((_, index) => googleEventCoversSlot(event, date, times[index], timezone))),
      })) : [];
      const laneEnds: number[] = [];
      const blocks = [...candidates, ...events]
        .flatMap(item => contiguousBlocks(ids, item.slots).map(block => ({ item, ...block })))
        .sort((a, b) => a.start - b.start)
        .map(block => {
          const freeLane = laneEnds.findIndex(end => end <= block.start);
          const lane = freeLane === -1 ? laneEnds.length : freeLane;
          laneEnds[lane] = block.start + block.length;
          return { ...block, lane };
        });
      return { date, ids, blocks, laneCount: laneEnds.length };
    });
  }, [dates, times, master, guest, bookings, proposalOverlays, participants, googleEvents, timezone, bookedSlots, confirmedBySlot, guestConfirmedBookings, availabilitySlots]);

  function commit(ids: string[], target: Stroke['target']) {
    if (typeof target === 'boolean') {
      for (const id of ids) {
        if (onPaintGuestSlot) onPaintGuestSlot(id, target);
        else if (activeSlots.has(id) !== target) onToggleGuestSlot?.(id);
      }
    } else if (onCommitHostBatch) {
      onCommitHostBatch(Object.fromEntries(ids.map(id => [id, target])));
    } else {
      for (const id of ids) onPaintHostSlot?.(id, target);
    }
  }

  function begin(id: string, cell: Cell, pointerId?: number) {
    if (directBooking) {
      onClickEmptySlotForBooking?.(id);
      return;
    }
    if (guest && !activeParticipantId) {
      onRequireParticipant?.();
      return;
    }
    const current = availabilitySlots[id] ?? 'neutral';
    const target = guest ? !activeSlots.has(id) :
      activeBrush === current ? 'neutral' : activeBrush ?? states[(states.indexOf(current) + 1) % states.length];
    if (pointerId === undefined) {
      commit([id], target);
      return;
    }
    grid.current?.setPointerCapture(pointerId);
    const next = { pointerId, target, anchor: cell, current: cell };
    liveStroke.current = next;
    setStroke(next);
  }

  function move(event: PointerEvent, grid: HTMLDivElement) {
    const active = liveStroke.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-grid-cell]');
    if (!cell || !grid.contains(cell)) return;
    const column = Number(cell.dataset.column);
    const index = Number(cell.dataset.index);
    if (column === active.current.column && index === active.current.index) return;
    liveStroke.current = { ...active, current: { column, index } };
    setStroke(liveStroke.current);
  }

  function cancel() {
    liveStroke.current = null;
    setStroke(null);
  }

  useEffect(() => {
    window.addEventListener('blur', cancel);
    return () => window.removeEventListener('blur', cancel);
  }, []);

  const dayWidths = columns.map(day => day.laneCount > 1 ? day.laneCount * 64 + 'px' : 'var(--day-width)');
  const gridStyle = {
    gridTemplateColumns: ['58px', ...dayWidths.map(width => `minmax(${width}, 1fr)`)].join(' '),
    minWidth: `calc(${['58px', ...dayWidths].join(' + ')})`,
  };
  const clickOnly = directBooking || (guest && !onPaintGuestSlot && !onToggleGuestSlot);

  return (
    <div className="isolate min-w-0 rounded-2xl border border-zinc-200 bg-white [--day-width:88px] sm:[--day-width:96px]">
      {/* Keep the header outside the horizontal scroller so it sticks to the page. */}
      <div className="sticky z-30 overflow-hidden rounded-t-2xl" style={{ top: stickyTopOffset }} ref={header}>
        <div className="grid bg-zinc-50" style={gridStyle}>
          <div className="sticky left-0 z-10 border-r border-b border-zinc-200 bg-zinc-50 px-2 py-3 text-xs font-semibold text-zinc-600">Uhrzeit</div>
          {columns.map(day => (
            <div key={day.date} className="border-r border-b border-zinc-200 px-2 py-3 text-center text-xs font-semibold text-zinc-800">
              {formatGermanDay(day.date)}
            </div>
          ))}
        </div>
      </div>
      <div className="overflow-x-auto rounded-b-2xl" onScroll={event => {
        if (header.current) header.current.scrollLeft = event.currentTarget.scrollLeft;
      }}>
        <div ref={grid} className="grid select-none" style={gridStyle}
          onPointerMove={event => move(event.nativeEvent, event.currentTarget)}
          onPointerUp={event => {
            if (liveStroke.current?.pointerId !== event.pointerId) return;
            move(event.nativeEvent, event.currentTarget);
            const final = liveStroke.current;
            cancel();
            if (final) commit(range(final), final.target);
          }}
          onPointerCancel={event => { if (liveStroke.current?.pointerId === event.pointerId) cancel(); }}
          onLostPointerCapture={event => { if (liveStroke.current?.pointerId === event.pointerId) cancel(); }}>
          <div className="sticky left-0 z-10 border-r border-zinc-200 bg-zinc-50">
            {times.map(time => (
              <div key={time} style={{ height: rowHeight }} className={`border-t px-2 pt-1.5 text-right tabular-nums ${boundary(time)} ${time.endsWith(':00') ? 'text-xs font-bold text-zinc-800' : time.endsWith(':30') ? 'text-[11px] text-zinc-600' : 'text-[9px] text-zinc-500'}`}>{time}</div>
            ))}
          </div>
          {columns.map((day, column) => (
            <div key={day.date} className="relative border-r border-zinc-200">
              {day.ids.map((id, index) => {
                const time = times[index];
                const confirmedTitle = guest ? confirmedBySlot.get(id) : undefined;
                const booked = Boolean(bookedSlots?.has(id));
                const blocked = isBlocked(id);
                const preview = previewSlots.has(id) ? stroke?.target : undefined;
                const state = booked && !master && confirmedTitle === undefined ? 'unavailable' :
                  typeof preview === 'string' ? preview : availabilitySlots[id] ?? 'neutral';
                const label = confirmedTitle === undefined ? appearance[state].label : 'Bestätigt: ' + confirmedTitle;
                return (
                  <button key={id} type="button" disabled={blocked}
                    data-grid-cell data-column={column} data-index={index}
                    data-slot={id} data-date={day.date} data-time={time} data-availability={state} data-state={state} data-booked={booked}
                    aria-label={formatGermanDay(day.date) + ', ' + time + ' Uhr, ' + (directBooking ? 'Termin eintragen' : label)}
                    aria-pressed={guest && !blocked ? (typeof preview === 'boolean' ? preview : activeSlots.has(id)) : undefined}
                    title={mode === 'preview_override' && booked ? 'Durch bestätigten Termin belegt' : label}
                    className={`group block w-full border-t text-zinc-700 enabled:hover:brightness-95 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-700 ${boundary(time)} ${appearance[state].background} ${directBooking ? 'cursor-crosshair' : ''}`}
                    style={{ height: rowHeight, ...(state === 'unavailable' && master ? stripe : undefined) }}
                    onPointerDown={event => {
                      pointerType.current = event.pointerType;
                      if (clickOnly || event.pointerType !== 'mouse' || event.button !== 0) return;
                      event.preventDefault();
                      begin(id, { column, index }, event.pointerId);
                    }}
                    onClick={event => {
                      if (clickOnly || event.detail === 0 || pointerType.current !== 'mouse') begin(id, { column, index });
                    }}
                  >
                    {directBooking && <span aria-hidden="true" className="invisible relative z-[1] rounded bg-white/90 px-1 text-lg leading-none group-hover:visible group-focus-visible:visible">+</span>}
                  </button>
                );
              })}
              {day.blocks.flatMap(({ item, start, length, lane }) => {
                const visible = item.participantId === activeParticipantId && stroke?.target === false
                  ? contiguousBlocks(day.ids, new Set(day.ids.slice(start, start + length).filter(id => !previewSlots.has(id))))
                  : [{ start, length }];
                return visible.map(block => {
                  const { booking, proposal, color, googleEvent } = item;
                  const style = googleEvent
                    ? {
                      top: block.start * rowHeight + 1,
                      height: block.length * rowHeight - 2,
                      width: `calc(${70 / day.laneCount}% - 3px)`,
                      left: `calc(${lane * 100 / day.laneCount}% + 2px)`,
                    }
                    : {
                      top: block.start * rowHeight + 1,
                      height: block.length * rowHeight - 2,
                      width: `calc(${100 / day.laneCount}% - 4px)`,
                      left: `calc(${lane * 100 / day.laneCount}% + 2px)`,
                      borderColor: color,
                      backgroundColor: color ? color + '42' : undefined,
                    };
                  const classes = googleEvent
                    ? 'absolute flex items-start justify-start overflow-hidden rounded-md border border-indigo-300/90 bg-indigo-100/75 px-1 py-0.5 text-left text-[10px] leading-[1.15] font-semibold text-indigo-950 backdrop-blur-[1px]'
                    : 'absolute flex justify-center gap-1 overflow-hidden rounded-md border px-1 py-1 text-center text-[11px] font-semibold ' +
                      (booking || item.confirmed ? 'border-emerald-800 bg-emerald-800 text-white' : 'text-zinc-900');
                  const content = googleEvent ? (
                    <span className="pointer-events-none whitespace-normal break-words">{item.label}</span>
                  ) : <>
                    <span className="pointer-events-none truncate">{item.label}</span>
                    {booking?.googleEventId && <CalendarCheck size={12} className="pointer-events-none mt-0.5 shrink-0" aria-label="Mit Google Kalender synchronisiert" />}
                  </>;
                  const key = item.id + '-' + block.start;
                  if (googleEvent && onClickGoogleEvent) return (
                    <button key={key} type="button" title={item.label + ' · Klicken zum Übernehmen'} style={style}
                      className={classes + ' cursor-pointer hover:bg-indigo-200/90 hover:border-indigo-400 focus-visible:outline-2 focus-visible:outline-indigo-600' + (stroke ? ' pointer-events-none' : '')}
                      onClick={event => {
                        event.stopPropagation();
                        onClickGoogleEvent(googleEvent);
                      }}>
                      {content}
                    </button>
                  );
                  if (!directBooking && (booking || proposal)) return (
                    <button type="button" title={proposal ? item.label + ' · ' + proposal.linkTitle : item.label}
                      key={key} style={style} className={classes + (stroke ? ' pointer-events-none' : ' hover:brightness-90')}
                      onClick={() => booking ? onClickBooking?.(booking) : proposal && onClickProposalOverlay?.(proposal, day.ids[block.start])}>
                      {content}
                    </button>
                  );
                  return <div key={key} title={item.label} style={style} className={classes + ' pointer-events-none'}>{content}</div>;
                });
              })}
              {addedGuestSlots.size > 0 && contiguousBlocks(day.ids, addedGuestSlots)
                .map(({ start, length }) => (
                  <div key={start} aria-hidden="true" className="pointer-events-none absolute inset-x-0.5 rounded-md border border-dashed border-emerald-700 bg-emerald-500/25"
                    style={{ top: start * rowHeight + 1, height: length * rowHeight - 2, borderColor: activeParticipant?.color }} />
                ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

