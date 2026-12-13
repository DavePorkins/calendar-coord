import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import { createBookingId } from '../lib/crypto';
import { isGoogleCalendarConfigured } from '../lib/googleCalendar';
import { buildRangesFromSlots, expandRangeToSlots, generateTimeBlocks, makeSlotId, parseSlotId } from '../lib/time';
import type { BookingDraft, ConfirmBookingModalProps } from '../lib/types';

const times = [...generateTimeBlocks('00:00', '24:00'), '24:00'];
const inputClass = 'mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900';

function formatNameList(names: string[]) {
  return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' & ' + names.at(-1);
}

function initialValues(booking: ConfirmBookingModalProps['booking'], response: ConfirmBookingModalProps['response'], initialSlotId?: string, linkTitle?: string) {
  if (booking) return booking;
  const slot = parseSlotId(initialSlotId ?? '') ?? parseSlotId([...(response?.slots ?? [])].sort()[0] ?? '');
  const date = slot?.date ?? new Intl.DateTimeFormat('sv-SE').format(new Date());
  const time = slot?.time ?? '09:00';
  const ranges = buildRangesFromSlots(response?.slots ?? [], [date])[date];
  const range = ranges.find(value => value.slice(0, 5) <= time && time < value.slice(-5));
  const name = response?.participantName.trim();
  const title = linkTitle?.trim();
  return {
    date,
    startTime: range?.slice(0, 5) ?? time,
    endTime: range?.slice(-5) ?? times[times.indexOf(time) + 1],
    title: name && !title?.toLocaleLowerCase('de-DE').includes(name.toLocaleLowerCase('de-DE'))
      ? `${title || 'Termin'} mit ${name}`
      : title ?? '',
    participantName: response?.participantName ?? '',
  };
}

export function ConfirmBookingModal({
  hostUid, booking, response, groupResponses = [], linkMode, linkTitle, initialSlotId, onSave, onDelete, onClose,
  googleConnected = false, initialCalendarDescription = '', syncOnOpen = false,
}: ConfirmBookingModalProps & { googleConnected?: boolean; initialCalendarDescription?: string; syncOnOpen?: boolean }) {
  const [values, setValues] = useState(() => initialValues(booking, response, initialSlotId, linkTitle));
  const [customTitle, setCustomTitle] = useState<string>();
  const [customName, setCustomName] = useState<string>();
  const [participantChoices, setParticipantChoices] = useState<Record<string, boolean>>({});
  const [guestMessage, setGuestMessage] = useState(booking?.guestMessage ?? '');
  const [id] = useState(() => booking?.id ?? createBookingId());
  const [description, setDescription] = useState(initialCalendarDescription);
  const [sync, setSync] = useState(isGoogleCalendarConfigured && (syncOnOpen || Boolean(booking?.googleEventId)));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const isGroup = linkMode === 'shared_group';
  const hasGroup = isGroup && groupResponses.length > 0;
  const { date, startTime, endTime } = values;
  const slots = new Set(hasGroup && endTime > startTime && parseSlotId(makeSlotId(date, startTime))
    ? expandRangeToSlots(date, startTime, endTime) : []);
  const overlappingIds = new Set(groupResponses.filter(person => person.slots.some(slot => slots.has(slot))).map(person => person.id));
  const previousIds = booking?.confirmedResponseIds ?? (booking?.responseId ? [booking.responseId] : undefined);
  const sameTime = booking?.date === date && booking.startTime === startTime && booking.endTime === endTime;
  const defaultIds = sameTime && previousIds ? new Set(previousIds) : overlappingIds;
  const selectedIds = new Set(defaultIds);
  for (const [id, selected] of Object.entries(participantChoices)) {
    if (selected) selectedIds.add(id);
    else selectedIds.delete(id);
  }
  const selectedResponseIds = [...selectedIds];
  const peopleById = new Map(groupResponses.map(person => [person.id, person]));
  const selectedParticipants = selectedResponseIds.flatMap(id => peopleById.get(id) ?? []);
  const generatedName = formatNameList(selectedParticipants.map(person => person.participantName));
  const groupTitle = linkTitle?.trim() || 'Termin';
  const generatedTitle = generatedName ? `${groupTitle} mit ${generatedName}` : groupTitle;
  const groupChanged = !sameTime || Object.keys(participantChoices).length > 0;
  const previousName = formatNameList((previousIds ?? []).flatMap(id => peopleById.get(id)?.participantName ?? []));
  const previousTitle = previousName ? `${groupTitle} mit ${previousName}` : groupTitle;
  const previousTitleWasGenerated = booking?.title === previousTitle
    || (booking?.title === groupTitle && groupTitle.toLocaleLowerCase('de-DE').includes(previousName.toLocaleLowerCase('de-DE')));
  const title = customTitle ?? (hasGroup && groupChanged && (!booking || previousTitleWasGenerated) ? generatedTitle : values.title);
  const participantName = customName ?? (hasGroup && groupChanged && (!booking || booking.participantName === previousName) ? generatedName : values.participantName);
  const notes = isGroup ? selectedParticipants : response ? [response] : [];

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    if (!title.trim() || endTime <= startTime) {
      setError(!title.trim() ? 'Bitte gib einen Titel ein.' : 'Das Ende muss nach dem Beginn liegen.');
      return;
    }
    const responseId = booking?.responseId ?? response?.id ?? null;
    const confirmedResponseIds = hasGroup ? selectedResponseIds
      : isGroup || !responseId ? previousIds ?? [] : [responseId];
    const draft: BookingDraft & { calendarDescription: string } = {
      id, hostUid, date, startTime, endTime,
      title: title.trim(), participantName: participantName.trim(),
      linkId: booking?.linkId ?? response?.linkId ?? groupResponses[0]?.linkId ?? null,
      responseId: hasGroup ? null : responseId,
      confirmedResponseIds,
      guestMessage: guestMessage.trim(),
      googleEventId: booking?.googleEventId ?? null,
      calendarDescription: description.trim(),
    };
    setPending(true);
    setError('');
    try {
      await onSave(draft, sync ? { description: description.trim() || draft.guestMessage || '' } : undefined);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Die Buchung konnte nicht gespeichert werden.');
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    if (!booking || !onDelete || pending) return;
    setPending(true);
    setError('');
    try {
      await onDelete(booking);
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Die Buchung konnte nicht gelöscht werden.');
    } finally {
      setPending(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="booking-heading"
      className="fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-lg overflow-auto rounded-2xl bg-white p-0 text-zinc-900 shadow-xl [color-scheme:light] backdrop:bg-zinc-950/45"
      onCancel={event => { event.preventDefault(); if (!pending) onClose(); }}
      onClick={event => { if (!pending && event.target === event.currentTarget) onClose(); }}>
      <form className="space-y-4 p-5 sm:p-6" onSubmit={submit}>
        <header className="flex items-center justify-between gap-3">
          <h2 id="booking-heading" className="text-xl font-semibold">{booking ? 'Buchung bearbeiten' : response ? 'Termin festlegen' : 'Termin direkt buchen'}</h2>
          <button type="button" aria-label="Schließen" disabled={pending} onClick={onClose} className="rounded-lg p-2 hover:bg-zinc-100"><X size={18} /></button>
        </header>
        <fieldset disabled={pending} className="space-y-4">
          <label className="block text-sm font-medium">Titel
            <input required autoFocus value={title} className={inputClass} onChange={event => setCustomTitle(event.target.value)} />
          </label>
          <label className="block text-sm font-medium">{isGroup ? 'Namen der Teilnehmenden' : 'Name der teilnehmenden Person'}
            <input value={participantName} className={inputClass} onChange={event => setCustomName(event.target.value)} />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="block text-sm font-medium">Datum
              <input required type="date" value={values.date} className={inputClass} onChange={event => setValues({ ...values, date: event.target.value })} />
            </label>
            <label className="block text-sm font-medium">Beginn
              <select value={values.startTime} className={inputClass} onChange={event => setValues({ ...values, startTime: event.target.value })}>
                {times.slice(0, -1).map(time => <option key={time}>{time}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium">Ende
              <select value={values.endTime} className={inputClass} onChange={event => setValues({ ...values, endTime: event.target.value })}>
                {times.slice(1).map(time => <option key={time}>{time}</option>)}
              </select>
            </label>
          </div>
          {hasGroup && <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Teilnehmende aus dieser Gruppe</legend>
            <div className="flex flex-wrap gap-1.5">
              {groupResponses.map(person => {
                const selected = selectedIds.has(person.id);
                return <button type="button" key={person.id} aria-pressed={selected}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm ${selected ? 'border-emerald-500 bg-emerald-50' : 'border-zinc-200 hover:bg-zinc-50'}`}
                  onClick={() => setParticipantChoices(current => ({ ...current, [person.id]: !selected }))}>
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: person.color }} />
                  {person.participantName}
                  {overlappingIds.has(person.id) && <span className="text-xs text-emerald-800">passt</span>}
                </button>;
              })}
            </div>
          </fieldset>}
          {notes.filter(person => person.note.trim()).map(person => <p key={person.id} className="whitespace-pre-wrap break-words rounded-lg bg-zinc-50 p-2 text-sm text-zinc-700">
            <strong>Notiz von {person.participantName}:</strong> „{person.note}“
          </p>)}
          <label className="block text-sm font-medium">Nachricht an Teilnehmende (optional)
            <textarea rows={2} value={guestMessage} className={inputClass} placeholder="Cool, dass es gepasst hat! Treffpunkt …" onChange={event => setGuestMessage(event.target.value)} />
          </label>
          <label className="block text-sm font-medium">Beschreibung für Google Kalender (optional)
            <textarea rows={2} value={description} className={inputClass} onChange={event => setDescription(event.target.value)} />
          </label>
          <div className="space-y-2 rounded-xl bg-zinc-50 p-3 text-sm">
            <label className="flex items-start gap-2 font-medium">
              <input type="checkbox" checked={sync} disabled={!isGoogleCalendarConfigured} className="mt-1 accent-emerald-700" onChange={event => setSync(event.target.checked)} />
              Auch in Google Kalender {booking?.googleEventId ? 'aktualisieren' : 'eintragen'}
            </label>
            {!isGoogleCalendarConfigured && <p className="text-zinc-600">Die Google-Kalender-Anbindung ist noch nicht eingerichtet. Du kannst die Buchung trotzdem speichern.</p>}
            {isGoogleCalendarConfigured && !googleConnected && <p className="text-zinc-600">Google Kalender ist noch nicht verbunden. Wenn du das Kästchen auswählst, kannst du den Kalender beim Speichern verbinden.</p>}
          </div>
        </fieldset>
        {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
        {confirmDelete && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">
            <span className="w-full">{booking?.googleEventId ? 'Buchung aus Calendar-Coord löschen? Der Eintrag bleibt in Google Kalender.' : 'Buchung löschen und die blockierte Zeit freigeben?'}</span>
            <button type="button" disabled={pending} onClick={() => void remove()} className="rounded-lg bg-rose-700 px-3 py-2 font-semibold text-white">Buchung endgültig löschen</button>
            <button type="button" disabled={pending} onClick={() => setConfirmDelete(false)} className="px-2 py-2 font-medium">Abbrechen</button>
          </div>
        )}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-4">
          {booking && onDelete && !confirmDelete && <button type="button" disabled={pending} onClick={() => setConfirmDelete(true)} className="text-sm font-medium text-rose-700 hover:underline">Buchung löschen</button>}
          <button type="submit" disabled={pending || confirmDelete} className="ml-auto rounded-lg bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50">
            {pending ? 'Bitte warten …' : booking ? 'Änderungen speichern' : 'Buchung speichern'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

