import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import { sha256Hex } from '../lib/crypto';
import { addDays, computeCuratedSlots, expandRangeToSlots, generateDateRange, generateTimeBlocks } from '../lib/time';
import type { LinkBuilderModalProps, LinkOverrideState, ShareLinkMode } from '../lib/types';
import { TimeGrid } from './TimeGrid';

const field = 'mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900';
const button = 'rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50';
const times = generateTimeBlocks('00:00', '24:00');
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const brushes: { state: LinkOverrideState; label: string; color: string }[] = [
  { state: 'available', label: 'Grün (Frei)', color: 'bg-emerald-400' },
  { state: 'maybe', label: 'Gelb (Puffer)', color: 'bg-amber-400' },
  { state: 'unavailable', label: 'Rot (Gesperrt)', color: 'bg-rose-400' },
  { state: 'neutral', label: 'Neutral', color: 'bg-zinc-500' },
];

function berlinToday() {
  const parts = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type)?.value).join('-');
}

export function LinkBuilderModal({ profile, link, initialPassword, masterByDate, bookedSlots, onSave, onClose }: LinkBuilderModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(link?.title ?? '');
  const [description, setDescription] = useState(link?.description ?? '');
  const [mode, setMode] = useState<ShareLinkMode>(link?.mode ?? 'private_1to1');
  const [startDate, setStartDate] = useState(() => link?.startDate ?? berlinToday());
  const [endDate, setEndDate] = useState(() => link?.endDate ?? addDays(berlinToday(), 6));
  const [dayStartTime, setDayStartTime] = useState(link?.dayStartTime ?? profile.defaultDayStart);
  const [dayEndTime, setDayEndTime] = useState(link?.dayEndTime ?? profile.defaultDayEnd);
  const [password, setPassword] = useState(initialPassword ?? '');
  const [invitedGuestName, setInvitedGuestName] = useState(link?.invitedGuestName ?? '');
  const [removePassword, setRemovePassword] = useState(false);
  const [notifyOnResponse, setNotifyOnResponse] = useState(link?.notifyOnResponse ?? true);
  const [overrides, setOverrides] = useState(link?.overrides ?? {});
  const [brush, setBrush] = useState<LinkOverrideState>('available');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const legacyPassword = Boolean(link?.passwordHash && !initialPassword);

  useEffect(() => { dialog.current?.showModal(); }, []);

  const maxEnd = datePattern.test(startDate) ? addDays(startDate, 20) : '';
  const validDates = Boolean(maxEnd && datePattern.test(endDate) && startDate <= endDate && endDate <= maxEnd);
  const validHours = dayStartTime < dayEndTime;
  const dates = validDates ? generateDateRange(startDate, endDate) : [];
  const curatedSlots = computeCuratedSlots(masterByDate, overrides, dates, dayStartTime, dayEndTime);
  const counts = { available: 0, maybe: 0 };
  for (const [slot, state] of Object.entries(curatedSlots)) {
    if (state !== 'unavailable' && !bookedSlots?.has(slot)) counts[state]++;
  }

  function blockWeekend() {
    const weekend = dates.filter(date => [0, 6].includes(new Date(date + 'T00:00:00Z').getUTCDay()));
    setOverrides(previous => {
      const next = { ...previous };
      for (const date of weekend) {
        for (const slot of expandRangeToSlots(date, '00:00', '24:00')) next[slot] = 'unavailable';
      }
      return next;
    });
  }

  function commitOverrides(changes: Record<string, LinkOverrideState>) {
    if (saving) return;
    const editable = Object.entries(changes).filter(([slot]) => !bookedSlots?.has(slot));
    if (editable.length) setOverrides(previous => ({ ...previous, ...Object.fromEntries(editable) }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving || !validDates || !validHours || !title.trim()) return;
    setSaving(true);
    setError('');
    try {
      const keepLegacyPassword = legacyPassword && !removePassword && !password;
      const plainPassword = removePassword ? null : password || null;
      const passwordHash = keepLegacyPassword ? link?.passwordHash ?? null : plainPassword ? await sha256Hex(plainPassword) : null;
      const guestName = mode === 'private_1to1' ? invitedGuestName.trim() : '';
      await onSave({
        hostUid: profile.uid, hostDisplayName: profile.displayName,
        title: title.trim(), description: description.trim(), mode: link?.mode ?? mode, status: link?.status ?? 'active',
        startDate, endDate, dayStartTime, dayEndTime, slotDurationMinutes: 15,
        passwordHash, notifyOnResponse, overrides, curatedSlots,
        ...(guestName ? { invitedGuestName: guestName } : {}),
      }, keepLegacyPassword ? undefined : plainPassword);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Der Terminlink konnte nicht gespeichert werden.');
    } finally {
      setSaving(false);
    }
  }

  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
    aria-labelledby="link-builder-title"
    className="m-auto max-h-[92dvh] w-[min(96vw,72rem)] flex-col overflow-hidden rounded-3xl border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl [color-scheme:light] backdrop:bg-zinc-950/45 open:flex">
    <form onSubmit={save} className="flex min-h-0 flex-col">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-zinc-100 px-5 py-4">
        <h2 id="link-builder-title" className="text-xl font-semibold">{link ? 'Terminlink bearbeiten' : 'Neuer Terminlink'}</h2>
        <button type="button" className={button} onClick={onClose} disabled={saving} aria-label="Schließen"><X className="size-5" /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
        <fieldset disabled={saving} className="space-y-4">
          <legend className="mb-2 font-semibold">Grundeinstellungen</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Titel<input className={field} required value={title} onChange={event => setTitle(event.target.value)} placeholder="Kaffee diese Woche" /></label>
            <label>Modus
              <select className={field} value={mode} disabled={Boolean(link)} onChange={event => setMode(event.target.value as ShareLinkMode)}>
                <option value="private_1to1">Privat (1:1)</option>
                <option value="shared_group">Gemeinsam (Gruppe)</option>
              </select>
              <span className="mt-1 block text-xs text-zinc-500">{link ? 'Der Modus bleibt nach dem Erstellen fest.' : mode === 'private_1to1' ? 'Gäste sehen nur ihren eigenen Eintrag.' : 'Alle Gäste sehen die Einträge der Gruppe.'}</span>
            </label>
            <label className="sm:col-span-2">Beschreibung <span className="text-zinc-500">(optional)</span>
              <textarea className={field} rows={2} value={description} onChange={event => setDescription(event.target.value)} />
            </label>
            <label>Startdatum<input className={field} type="date" required value={startDate} onChange={event => {
              const next = event.target.value;
              setStartDate(next);
              if (datePattern.test(next) && (!endDate || endDate < next || endDate > addDays(next, 20))) setEndDate(addDays(next, 6));
            }} /></label>
            <label>Enddatum<input className={field} type="date" required min={startDate} max={maxEnd} value={endDate} onChange={event => setEndDate(event.target.value)} />
              <span className="mt-1 block text-xs text-zinc-500">Maximal 21 Tage.</span>
            </label>
            {mode === 'private_1to1' && <label>Eingeladene Person <span className="text-zinc-500">(optional)</span>
              <input className={field} name="invitedGuestName" maxLength={40} placeholder="z. B. Mika" value={invitedGuestName}
                onChange={event => setInvitedGuestName(event.target.value)} />
            </label>}
            <label>Zugangscode / Passwort <span className="text-zinc-500">(optional)</span>
              <input className={field} type="text" name="access-code-hint" autoComplete="off" spellCheck={false}
                data-1p-ignore="true" data-lpignore="true" value={password} disabled={removePassword}
                placeholder={legacyPassword ? 'Code gesetzt – neu eingeben zum Ändern' : undefined}
                onChange={event => setPassword(event.target.value)} />
            </label>
            <div className="flex flex-col justify-center gap-2">
              {legacyPassword && <label className="flex items-center gap-2">
                <input type="checkbox" checked={removePassword} onChange={event => setRemovePassword(event.target.checked)} /> Passwort entfernen
              </label>}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={notifyOnResponse} onChange={event => setNotifyOnResponse(event.target.checked)} /> Neue Antworten hervorheben
              </label>
            </div>
          </div>
        </fieldset>
        <fieldset disabled={saving} className="min-w-0 space-y-3">
          <legend className="mb-2 font-semibold">Gast-Vorschau</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Erste sichtbare Uhrzeit
              <select className={field} value={dayStartTime} onChange={event => setDayStartTime(event.target.value)}>
                {times.map(time => <option key={time}>{time}</option>)}
              </select>
            </label>
            <label>Letzte sichtbare Uhrzeit
              <select className={field} value={dayEndTime} onChange={event => setDayEndTime(event.target.value)}>
                {[...times.slice(1), '24:00'].map(time => <option key={time}>{time}</option>)}
              </select>
            </label>
          </div>
          {validDates && validHours ? <>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Verfügbarkeit im Raster markieren">
              {brushes.map(({ state, label, color }) => <button key={state} type="button"
                className={button + (state === brush ? ' ring-2 ring-zinc-800' : '')} aria-pressed={state === brush} onClick={() => setBrush(state)}>
                <span className={'mr-2 inline-block size-2.5 rounded-full ' + color} aria-hidden="true" />{label}
              </button>)}
              <button type="button" className={button} onClick={() => setOverrides({})}>Anpassungen zurücksetzen (Master übernehmen)</button>
              <button type="button" className={button} onClick={blockWeekend}>Wochenende sperren</button>
            </div>
            <p className="text-sm text-zinc-600">{counts.available} freie Viertelstunden · {counts.maybe} mit Puffer · Rot ist gesperrt/belegt</p>
            <TimeGrid mode="preview_override" dates={dates} dayStartTime={dayStartTime} dayEndTime={dayEndTime}
              availabilitySlots={curatedSlots} bookedSlots={bookedSlots} activeBrush={brush}
              onCommitHostBatch={commitOverrides} onPaintHostSlot={(slot, state) => commitOverrides({ [slot]: state })} />
          </> : <p role="status" className="text-amber-700">{validDates ? 'Die Endzeit muss nach der Startzeit liegen.' : 'Wähle einen Datumsbereich von 1 bis 21 Tagen.'}</p>}
        </fieldset>
        {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-zinc-200 bg-white px-5 py-3.5">
        <button type="button" className={button} disabled={saving} onClick={onClose}>Abbrechen</button>
        <button type="submit" className="rounded-xl bg-emerald-700 px-4 py-2 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
          disabled={saving || !title.trim() || !validDates || !validHours}>
          {saving ? 'Wird gespeichert …' : link ? 'Änderungen speichern' : 'Link speichern & kopieren'}
        </button>
      </footer>
    </form>
  </dialog>;
}

