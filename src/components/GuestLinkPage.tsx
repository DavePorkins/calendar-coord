import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, LoaderCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { COLOR_LABELS, COLOR_PALETTE, createResponseId, findColorOwner, isValidLinkId, pickNextUnusedColor, sanitizeName, sha256Hex } from '../lib/crypto';
import { createResponse, deleteResponse, subscribeLinkResponses, subscribePublicBusyDays, subscribeShareLinkById, subscribeSingleResponse, updateResponseProfile, updateResponseSlots } from '../lib/firestoreApi';
import { formatGermanDay, generateDateRange } from '../lib/time';
import type { LinkResponseDoc, ResponseConfirmation, ShareLinkDoc } from '../lib/types';
import { AgentReadableSummary } from './AgentReadableSummary';
import { TimeGrid } from './TimeGrid';

const panel = 'rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm sm:p-5';
const field = 'rounded-xl border border-zinc-300 bg-white px-3 py-2 text-zinc-900';
const button = 'inline-flex min-h-10 items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50';
const primary = 'inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50';
const emptyBusy = new Set<string>();
const githubRepoUrl = import.meta.env.VITE_GITHUB_REPO_URL?.trim();
const validResponseId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
type ProfileDraft = Pick<LinkResponseDoc, 'participantName' | 'note' | 'color'>;

function AvailabilityLegend() {
  return <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-600">
    <span><span className="text-emerald-600" aria-hidden="true">●</span> Frei</span>
    <span aria-hidden="true">·</span>
    <span><span className="text-amber-500" aria-hidden="true">●</span> Puffer</span>
    <span aria-hidden="true">·</span>
    <span><span className="text-rose-600" aria-hidden="true">●</span> Nicht verfügbar</span>
  </p>;
}

function GitHubLink() {
  return githubRepoUrl && <a className="underline underline-offset-2 hover:text-zinc-900"
    href={githubRepoUrl} target="_blank" rel="noopener noreferrer">Open Source auf GitHub ↗</a>;
}

function GuestFooter({ mode }: { mode?: ShareLinkDoc['mode'] }) {
  const infoDialog = useRef<HTMLDialogElement>(null);

  return <footer className="border-t border-zinc-200 pt-3 text-xs text-zinc-600">
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span>Erstellt mit Calendar-Coord</span>
      <span aria-hidden="true">·</span>
      <span className="rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-700">Made with AI</span>
      <span aria-hidden="true">·</span>
      <button className="underline underline-offset-2 hover:text-zinc-900" type="button"
        onClick={() => infoDialog.current?.showModal()}>Datenschutz &amp; Info</button>
      {githubRepoUrl && <><span aria-hidden="true">·</span><GitHubLink /></>}
    </div>
    <dialog ref={infoDialog} aria-labelledby="guest-info-title"
      className={panel + ' m-auto max-h-[85dvh] w-[min(92vw,28rem)] overflow-y-auto text-sm text-zinc-700 backdrop:bg-zinc-950/45'}>
      <h2 id="guest-info-title" className="mb-3 text-lg font-semibold text-zinc-900">Datenschutz &amp; Info</h2>
      <div className="space-y-2">
        <p><strong>Made with AI.</strong> Diese kleine Web-App wurde mithilfe von KI-Tools programmiert. Die Nutzung ist komplett freiwillig.</p>
        <p><strong>Kein Konto &amp; keine E-Mail nötig.</strong> Verwende einfach deinen Vornamen oder ein Pseudonym.</p>
        <p><strong>Datensparsam.</strong> Für deinen Vorschlag speichern wir nur den gewählten Namen, deine Farbe, deine optionale Notiz und die ausgewählten Zeitfenster.</p>
        <p><strong>Privatsphäre.</strong> {mode === 'shared_group'
          ? 'Bei diesem Gruppenlink sind dein Name, deine Notiz und deine markierten Zeiten für alle sichtbar, die diesen Link öffnen.'
          : 'Bei diesem 1:1-Link sind deine Vorschläge nur für den Gastgeber sichtbar – andere Gäste sehen sie nicht.'}</p>
        <p><strong>Open Source &amp; selbst hostbar.</strong> Der Quellcode ist offen einsehbar. Du kannst Calendar-Coord im Firebase Spark-Plan kostenlos selbst hosten. {githubRepoUrl && <GitHubLink />}</p>
      </div>
      <form method="dialog" className="mt-4 flex justify-end">
        <button className={button} autoFocus>Schließen</button>
      </form>
    </dialog>
  </footer>;
}

function storageRead(kind: 'localStorage' | 'sessionStorage', key: string) {
  try { return window[kind].getItem(key); } catch { return null; }
}

function storageWrite(kind: 'localStorage' | 'sessionStorage', key: string, value: string | null) {
  try {
    if (value === null) window[kind].removeItem(key);
    else window[kind].setItem(key, value);
  } catch {
    // The current page retains the value when storage is disabled.
  }
}

function Loading({ children }: { children: string }) {
  return <p role="status" className="flex items-center gap-2 text-zinc-600">
    <LoaderCircle aria-hidden="true" className="size-5 animate-spin" />{children}
  </p>;
}

function PasswordGate({ link, onUnlock }: { link: ShareLinkDoc; onUnlock: (hash: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setChecking(true);
    try {
      const hash = await sha256Hex(password);
      if (hash === link.passwordHash) onUnlock(hash);
      else setError('Der Zugangscode stimmt nicht.');
    } catch {
      setError('Der Zugangscode konnte nicht geprüft werden.');
    } finally {
      setChecking(false);
    }
  }

  return <form className={panel + ' mx-auto max-w-sm space-y-4'} autoComplete="off" onSubmit={submit}>
    <div className="flex items-center justify-between gap-2">
      <h1 className="text-xl font-semibold">Terminlink mit Zugangscode</h1>
      <span className="shrink-0 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">Made with AI</span>
    </div>
    <label className="grid gap-1">Zugangscode
      <input className={field} type="text" name="invite-access-code" autoComplete="off" spellCheck={false}
        autoCapitalize="none" data-1p-ignore="true" data-lpignore="true" autoFocus required value={password}
        onChange={event => setPassword(event.target.value)} />
    </label>
    {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    <button className={primary} disabled={checking}>{checking ? 'Wird geprüft …' : 'Terminlink öffnen'}</button>
  </form>;
}

export function GuestLinkPage({ linkId }: { linkId: string }) {
  const [link, setLink] = useState<ShareLinkDoc | null>();
  const [linkError, setLinkError] = useState(false);
  const unlockKey = 'calendercoord_unlock_' + linkId;
  const [unlocked, setUnlocked] = useState(() => storageRead('sessionStorage', unlockKey));
  const [busy, setBusy] = useState<{ key: string; slots?: Set<string>; failed?: boolean }>();
  const hostUid = link?.hostUid;
  const startDate = link?.startDate;
  const endDate = link?.endDate;
  const busyKey = [hostUid, startDate, endDate].join('/');

  useEffect(() => {
    if (!isValidLinkId(linkId)) return;
    return subscribeShareLinkById(linkId, setLink, () => setLinkError(true));
  }, [linkId]);

  useEffect(() => {
    if (!hostUid || !startDate || !endDate) return;
    return subscribePublicBusyDays(hostUid, startDate, endDate,
      days => setBusy({ key: busyKey, slots: new Set(days.flatMap(day => day.bookedSlots)) }),
      () => setBusy({ key: busyKey, failed: true }),
    );
  }, [hostUid, startDate, endDate, busyKey]);

  const busyData = busy?.key === busyKey ? busy : undefined;
  const bookedSlots = busyData?.slots ?? emptyBusy;
  return <main className="mx-auto min-h-screen max-w-7xl space-y-3 bg-zinc-50 px-3 py-4 text-zinc-900 sm:px-6">
    {linkError ? <p role="alert">Der Terminlink konnte nicht geladen werden. Lade die Seite bitte neu.</p>
      : !isValidLinkId(linkId) || link === null ? <h1 className="text-2xl font-semibold">Link nicht gefunden</h1>
      : !link ? <Loading>Terminlink wird geladen …</Loading>
      : link.passwordHash && unlocked !== link.passwordHash ? <PasswordGate key={link.passwordHash} link={link} onUnlock={hash => {
        storageWrite('sessionStorage', unlockKey, hash);
        setUnlocked(hash);
      }} />
      : <>
        <header className="space-y-1 rounded-2xl border border-zinc-200 bg-white px-3 py-2.5 shadow-sm sm:px-4">
          <div className="flex items-start justify-between gap-2">
            <h1 className="text-xl font-semibold sm:text-2xl">{link.title}</h1>
            <span className="mt-0.5 shrink-0 rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600">Made with AI</span>
          </div>
          <p className="text-xs text-zinc-600">
            {link.mode === 'private_1to1' ? 'Privater 1:1-Termin' : 'Gruppentermin'}{link.hostDisplayName && ' · ' + link.hostDisplayName}
            {' · '}{formatGermanDay(link.startDate)} bis {formatGermanDay(link.endDate)} · {link.dayStartTime}–{link.dayEndTime} Uhr · Berliner Zeit
          </p>
          {link.description && <p className="whitespace-pre-wrap text-sm text-zinc-700">{link.description}</p>}
        </header>
        {busyData?.failed && <p role="alert" className="text-amber-700">Belegte Zeiten konnten nicht geladen werden.</p>}
        {link.status !== 'active' ? <>
          <div className={panel + ' space-y-2'}>
            <p role="status">Dieser Terminlink ist geschlossen.</p>
            <AvailabilityLegend />
          </div>
          <GuestGrid link={link} bookedSlots={bookedSlots} participants={[]} />
        </> : <GuestBoard key={link.id} link={link} bookedSlots={bookedSlots} busyReady={Boolean(busyData?.slots)} />}
      </>}
    <GuestFooter mode={link?.mode} />
  </main>;
}

function GuestGrid({ link, bookedSlots, participants, activeId, onPaint, onToggle, onRequire, summaryParticipants, guestConfirmedBookings, ownResponseId }: {
  link: ShareLinkDoc; bookedSlots: Set<string>; participants: LinkResponseDoc[]; activeId?: string | null;
  onPaint?: (slot: string, selected: boolean) => void;
  onToggle?: (slot: string) => void;
  onRequire?: () => void;
  summaryParticipants?: LinkResponseDoc[];
  guestConfirmedBookings?: ResponseConfirmation[];
  ownResponseId?: string | null;
}) {
  return <>
    <div className="min-w-0 overflow-x-auto">
      <TimeGrid dates={generateDateRange(link.startDate, link.endDate)} dayStartTime={link.dayStartTime}
        dayEndTime={link.dayEndTime} mode={link.mode === 'private_1to1' ? 'guest_1to1' : 'guest_shared'}
        availabilitySlots={link.curatedSlots} bookedSlots={bookedSlots} participants={participants} guestConfirmedBookings={guestConfirmedBookings}
        activeParticipantId={activeId} onPaintGuestSlot={onPaint} onToggleGuestSlot={onToggle} onRequireParticipant={onRequire} />
    </div>
    <AgentReadableSummary mode="guest" link={link} bookedSlots={bookedSlots} participants={summaryParticipants ?? participants} ownResponseId={ownResponseId} />
  </>;
}

function GuestBoard({ link, bookedSlots, busyReady }: { link: ShareLinkDoc; bookedSlots: Set<string>; busyReady: boolean }) {
  const privateLink = link.mode === 'private_1to1';
  const responseKey = 'calendercoord_resp_' + link.id;
  const [ownId, setOwnId] = useState(() => {
    const saved = storageRead('localStorage', responseKey);
    return saved && validResponseId.test(saved) ? saved : null;
  });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [responses, setResponses] = useState<LinkResponseDoc[]>();
  const [loadError, setLoadError] = useState(false);
  const [editor, setEditor] = useState<{ id?: string; draft: ProfileDraft } | null>(null);
  const [slotDraft, setSlotDraft] = useState<{ id: string; slots: string[] }>();
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LinkResponseDoc | null>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const writing = useRef(false);

  useEffect(() => {
    const failed = () => setLoadError(true);
    if (!privateLink) return subscribeLinkResponses(link.id, setResponses, failed);
    if (!ownId) return;
    return subscribeSingleResponse(link.id, ownId, response => setResponses(response?.id === ownId ? [response] : []), failed);
  }, [link.id, ownId, privateLink]);
  useEffect(() => { if (deleteTarget) deleteDialog.current?.showModal(); }, [deleteTarget]);
  useEffect(() => { if (editor) nameInput.current?.focus(); }, [editor?.id, Boolean(editor)]);

  const mine = privateLink ? responses?.find(response => response.id === ownId) : undefined;
  const participants = privateLink ? (mine ? [mine] : []) : responses ?? [];
  const active = privateLink ? mine : participants.find(response => response.id === activeId);
  const loading = responses === undefined && (!privateLink || ownId !== null) && !loadError;
  const visibleParticipants = participants.map(response =>
    response.id === slotDraft?.id ? { ...response, slots: slotDraft.slots } : response,
  );
  const guestConfirmedBookings = privateLink ? active?.confirmedBookings ?? [] : [...new Map(
    visibleParticipants.flatMap(response => (response.confirmedBookings ?? []).map(booking => [booking.bookingId, booking] as const)),
  ).values()];
  const autoEditor = !editor && !loading && !loadError && !participants.length;
  const suggestedName = privateLink && !ownId ? link.invitedGuestName ?? '' : '';
  const profileEditor = editor ?? (autoEditor ? { draft: { participantName: suggestedName, color: COLOR_PALETTE[0], note: '' } } : null);
  const otherParticipants = privateLink ? [] : participants.filter(response => response.id !== profileEditor?.id);
  const replacementColor = profileEditor && !editing && findColorOwner(profileEditor.draft.color, otherParticipants)
    ? COLOR_PALETTE.find(color => !findColorOwner(color, otherParticipants))
    : undefined;
  const displayEditor = profileEditor && replacementColor
    ? { ...profileEditor, draft: { ...profileEditor.draft, color: replacementColor } }
    : profileEditor;
  const colorTaken = !editing && Boolean(displayEditor && findColorOwner(displayEditor.draft.color, otherParticipants));

  useEffect(() => {
    if (editor && replacementColor) {
      setEditor({ ...editor, draft: { ...editor.draft, color: replacementColor } });
    }
  }, [editor, replacementColor]);

  useEffect(() => {
    if (!slotDraft || status === 'saving' || status === 'failed' || editing || deleteTarget || loadError) return;
    const timeout = window.setTimeout(() => { void saveSlots(slotDraft); }, 650);
    return () => window.clearTimeout(timeout);
  }, [slotDraft, status, editing, deleteTarget, loadError]);

  function openEditor(response?: LinkResponseDoc) {
    setError('');
    setEditor(response
      ? { id: response.id, draft: { participantName: response.participantName, note: response.note, color: response.color } }
      : { draft: { participantName: suggestedName, note: '', color: pickNextUnusedColor(participants.map(item => item.color)) } });
  }

  function changeProfile(change: Partial<ProfileDraft>) {
    if (displayEditor) setEditor({ ...displayEditor, draft: { ...displayEditor.draft, ...change } });
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!displayEditor || colorTaken || writing.current || loadError) return;
    const participantName = sanitizeName(displayEditor.draft.participantName);
    if (!participantName) return;
    const profile = { ...displayEditor.draft, participantName, note: displayEditor.draft.note.trim() };
    writing.current = true;
    setEditing(true);
    setError('');
    try {
      if (displayEditor.id) {
        await updateResponseProfile(link.id, displayEditor.id, profile);
      } else {
        const id = createResponseId();
        await createResponse(link, profile, [], id);
        storageWrite('localStorage', responseKey, id);
        setOwnId(id);
        if (privateLink) {
          setResponses(undefined);
        } else {
          setActiveId(id);
        }
      }
      setEditor(null);
      setStatus('idle');
    } catch {
      setError('Der Eintrag konnte nicht gespeichert werden. Bitte versuche es erneut.');
    } finally {
      writing.current = false;
      setEditing(false);
    }
  }

  async function saveSlots(draft = slotDraft) {
    if (!draft || writing.current || loadError) return;
    writing.current = true;
    setStatus('saving');
    setError('');
    try {
      await updateResponseSlots(link.id, draft.id, draft.slots);
      setSlotDraft(current => current === draft ? undefined : current);
      setStatus('saved');
    } catch {
      setStatus('failed');
    } finally {
      writing.current = false;
    }
  }

  function paint(slot: string, selected?: boolean) {
    if (!busyReady || loadError) return;
    if (!active) {
      if (!displayEditor) openEditor();
      else nameInput.current?.focus();
      return;
    }
    const currentSlots = slotDraft?.id === active.id ? slotDraft.slots : active.slots;
    const adding = selected ?? !currentSlots.includes(slot);
    if (adding && (bookedSlots.has(slot) || link.curatedSlots[slot] === 'unavailable')) return;
    if (adding && !currentSlots.includes(slot) && currentSlots.length >= 1000) {
      setError('Pro Eintrag sind höchstens 1.000 Viertelstunden möglich.');
      return;
    }
    setSlotDraft(current => {
      const slots = new Set(current?.id === active.id ? current.slots : active.slots);
      if (selected ?? !slots.has(slot)) {
        if (slots.size >= 1000) return current;
        slots.add(slot);
      } else slots.delete(slot);
      return { id: active.id, slots: [...slots] };
    });
    if (status !== 'saving') setStatus('idle');
  }

  async function remove() {
    if (!deleteTarget || writing.current) return;
    writing.current = true;
    setEditing(true);
    setError('');
    try {
      await deleteResponse(link.id, deleteTarget.id);
      if (deleteTarget.id === ownId) {
        storageWrite('localStorage', responseKey, null);
        setOwnId(null);
      }
      if (privateLink) {
        setResponses([]);
      } else setActiveId(null);
      setEditor(null);
      setSlotDraft(undefined);
      setStatus('idle');
      setDeleteTarget(null);
    } catch {
      setError('Der Eintrag konnte nicht gelöscht werden. Bitte versuche es erneut.');
    } finally {
      writing.current = false;
      setEditing(false);
    }
  }

  const pending = Boolean(slotDraft) || status === 'saving';
  const lockParticipantActions = pending || editing || loading || loadError;
  return <>
    <section className="space-y-2 rounded-2xl border border-zinc-200 bg-white px-3 py-2.5 shadow-sm sm:px-4"
      aria-label={privateLink ? 'Dein Eintrag' : 'Teilnehmende'}>
      {loading && <Loading>Einträge werden geladen …</Loading>}
      {loadError && <p role="alert" className="text-rose-700">Die Einträge konnten nicht geladen werden. Lade die Seite bitte neu.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {participants.map(response => <button key={response.id} className={button + (active?.id === response.id ? ' !border-zinc-900 !bg-zinc-900 !text-white' : '')}
          type="button" aria-pressed={active?.id === response.id} disabled={lockParticipantActions}
          onClick={() => { setActiveId(response.id); setEditor(null); setStatus('idle'); }}>
          <span className="size-3 rounded-sm" style={{ backgroundColor: response.color }} aria-hidden="true" />{response.participantName}
        </button>)}
        {!privateLink && !displayEditor && <button className={button} type="button" disabled={lockParticipantActions || participants.length >= 50} onClick={() => openEditor()}>
          <Plus className="size-4" aria-hidden="true" /> Name hinzufügen
        </button>}
        {active && <>
          <button className={button} type="button" disabled={lockParticipantActions} onClick={() => openEditor(active)}>
            <Pencil className="size-4" aria-hidden="true" /> Bearbeiten
          </button>
          <button className={button} type="button" disabled={editing || status === 'saving' || loadError} onClick={() => setDeleteTarget(active)}>
            <Trash2 className="size-4" aria-hidden="true" /> Löschen
          </button>
          <div className="inline-flex h-10 w-40 shrink-0 items-center justify-center whitespace-nowrap text-sm font-medium text-emerald-700">
            {status === 'failed'
              ? <button className="rounded-lg px-2 py-1 text-rose-700 underline hover:bg-rose-50" type="button" disabled={editing || loadError}
                onClick={() => void saveSlots()}>Erneut speichern</button>
              : <span role="status">{pending ? 'Speichert …' : 'Live gespeichert ✓'}</span>}
          </div>
        </>}
      </div>
      {displayEditor && <form className="flex flex-wrap items-end gap-2" onSubmit={saveProfile}>
        <label className="grid w-36 max-w-full gap-1 text-xs font-medium">Name
          <input ref={nameInput} className={field + ' min-w-0 px-2 py-1.5 text-sm'} required maxLength={40} autoComplete="given-name" placeholder="Dein Name"
            value={displayEditor.draft.participantName} onChange={event => changeProfile({ participantName: event.target.value })} />
        </label>
        <label className="grid w-44 max-w-full gap-1 text-xs font-medium">Notiz (optional)
          <input className={field + ' min-w-0 px-2 py-1.5 text-sm'} maxLength={300} placeholder="z. B. nachmittags"
            value={displayEditor.draft.note} onChange={event => changeProfile({ note: event.target.value })} />
        </label>
        <div className="flex min-h-9 flex-wrap items-center gap-1.5 px-1" role="group" aria-label="Farbe">
          {COLOR_PALETTE.map(color => {
            const taken = Boolean(findColorOwner(color, otherParticipants));
            const selected = displayEditor.draft.color.toUpperCase() === color;
            const label = COLOR_LABELS[color] + (taken ? ' (vergeben)' : '');
            return <button key={color} type="button" title={label} aria-label={label} aria-pressed={selected}
              disabled={taken || lockParticipantActions} style={{ backgroundColor: color }}
              className={'relative grid size-6 shrink-0 place-items-center overflow-hidden rounded-full text-white ' +
                (selected ? 'ring-2 ring-zinc-800 ring-offset-2 ' : '') + (taken ? 'opacity-35' : '')}
              onClick={() => changeProfile({ color })}>
              {taken ? <span aria-hidden="true" className="absolute h-0.5 w-7 -rotate-45 bg-zinc-900" />
                : selected && <Check className="size-4" aria-hidden="true" />}
            </button>;
          })}
        </div>
        <button type="submit" className="inline-grid size-9 place-items-center rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50"
          aria-label={displayEditor.id ? 'Änderungen speichern' : 'Eintrag anlegen'}
          disabled={!sanitizeName(displayEditor.draft.participantName) || colorTaken || lockParticipantActions}>
          {editing ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-5" aria-hidden="true" />}
        </button>
        {editor && !autoEditor && participants.length > 0 && <button className={button} type="button" disabled={editing} onClick={() => setEditor(null)}>Abbrechen</button>}
        {colorTaken && <p role="status" className="w-full text-sm text-amber-700">Alle Farben sind vergeben.</p>}
      </form>}
      <p className="text-xs text-zinc-600">
        {active ? 'Markiere alle Zeiten, zu denen du kannst.' : 'Wähle einen Namen aus oder lege einen Eintrag an.'}
      </p>
      <AvailabilityLegend />
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
    </section>
    {guestConfirmedBookings.length > 0 && <section role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
      <h2 className="flex items-center gap-2 font-semibold"><Check className="size-5" aria-hidden="true" />Termin bestätigt</h2>
      <ul className="mt-1 space-y-2 text-sm">
        {guestConfirmedBookings.map(booking => <li key={booking.bookingId}>
          <strong>{booking.title}</strong> · {formatGermanDay(booking.date)}, {booking.startTime}–{booking.endTime} Uhr
          {booking.message && <p className="whitespace-pre-wrap wrap-break-word text-emerald-800">{booking.message}</p>}
        </li>)}
      </ul>
    </section>}
    <GuestGrid link={link} bookedSlots={bookedSlots} participants={visibleParticipants} activeId={active?.id}
      summaryParticipants={participants} guestConfirmedBookings={guestConfirmedBookings} ownResponseId={ownId}
      onPaint={busyReady && !editing && !deleteTarget ? paint : undefined}
      onToggle={busyReady && !editing && !deleteTarget ? slot => paint(slot) : undefined}
      onRequire={() => { if (!loadError && !loading) { if (!displayEditor) openEditor(); else nameInput.current?.focus(); } }} />
    {deleteTarget && <dialog ref={deleteDialog} className={'m-auto w-[min(90vw,26rem)] text-zinc-900 [color-scheme:light] backdrop:bg-zinc-950/45 ' + panel}
      aria-labelledby="delete-entry-title" onCancel={event => { event.preventDefault(); if (!editing) setDeleteTarget(null); }}>
      <h2 id="delete-entry-title" className="text-lg font-semibold">Eintrag von {deleteTarget.participantName} löschen?</h2>
      <p className="my-3 text-sm text-zinc-600">Auch die vorgeschlagenen Zeiten werden gelöscht.</p>
      {error && <p role="alert" className="my-2 text-sm text-rose-700">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className={button} type="button" autoFocus disabled={editing} onClick={() => setDeleteTarget(null)}>Abbrechen</button>
        <button className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" type="button" disabled={editing} onClick={() => void remove()}>Eintrag löschen</button>
      </div>
    </dialog>}
  </>;
}

