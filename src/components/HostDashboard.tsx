import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Bell, Bot, CalendarDays, Check, ChevronLeft, ChevronRight, Clipboard, Link2, List, LoaderCircle, LogOut, Plus } from 'lucide-react';
import { AgentReadableSummary, buildHostCoordinationPayload } from './AgentReadableSummary';
import { ConfirmBookingModal } from './ConfirmBookingModal';
import { LinkBuilderModal } from './LinkBuilderModal';
import { googleEventCoversSlot, googleEventLocalRange, TimeGrid } from './TimeGrid';
import {
  createShareLink, deleteAgentFeed, deleteBookingAndSyncBusy, deleteShareLink, getLinkSecretPassword,
  markLinkViewed, saveAgentFeed, saveAvailabilityDay,
  saveBookingAndSyncBusy, subscribeAvailabilityDays, subscribeHostAllResponses, subscribeHostBookings,
  subscribeHostLinks, updateShareLink, updateUserProfile,
} from '../lib/firestoreApi';
import { createAgentToken } from '../lib/crypto';
import {
  createGoogleCalendarEvent, fetchGoogleCalendarEvents, isGoogleCalendarConfigured,
  requestGoogleCalendarToken, updateGoogleCalendarEvent,
} from '../lib/googleCalendar';
import { addDays, buildRangesFromSlots, formatGermanDay, generateTimeBlocks, getWeekDates, makeSlotId, parseSlotId } from '../lib/time';
import type {
  AvailabilityDayDoc, AvailabilityState, BookingDraft, ConfirmedBooking, GoogleCalendarEvent,
  LinkOverrideState, LinkResponseDoc, ProposalOverlayItem, ShareLinkDoc, ShareLinkDraft, UserProfile,
} from '../lib/types';

export interface HostDashboardProps {
  profile: UserProfile;
  onSignOut: () => Promise<void>;
}

type DaySlots = Record<string, AvailabilityState>;
type DayEdit = { slots: DaySlots; timer?: number; saving: boolean; saved: boolean };
type BookingEditor = { booking?: ConfirmedBooking; response?: LinkResponseDoc; linkTitle?: string; slot?: string; sync?: boolean };
const times = [...generateTimeBlocks('00:00', '24:00'), '24:00'];
const button = 'inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-2 py-1.5 text-sm font-medium hover:bg-zinc-50 disabled:opacity-50 sm:px-3';
const primary = 'inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2 py-1.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:px-3';
const iconButton = 'inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 disabled:opacity-50';
const calendarAction = 'inline-flex items-center gap-1 whitespace-nowrap px-1.5 py-1.5 text-xs font-medium sm:px-2 sm:text-sm';
const panel = 'rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm sm:p-4';
const badge = 'rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700';
const unreadBadge = 'rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900';
const tabs = [
  { id: 'calendar', label: 'Kalender', Icon: CalendarDays },
  { id: 'links', label: 'Links', Icon: Link2 },
  { id: 'overview', label: 'Übersicht', Icon: List },
] as const;
const brushes = [
  { state: 'available', label: 'Frei', color: 'bg-emerald-500' },
  { state: 'maybe', label: 'Puffer', color: 'bg-amber-400' },
  { state: 'unavailable', label: 'Belegt', color: 'bg-rose-500' },
  { state: 'neutral', label: 'Neutral', color: 'bg-zinc-400' },
] as const;
const modeLabel = (mode: ShareLinkDoc['mode']) => mode === 'private_1to1' ? 'Privat (1:1)' : 'Gruppe';
const responseKey = (response: LinkResponseDoc) => response.linkId + '/' + response.id;
const errorText = (value: unknown) => value instanceof Error ? value.message : 'Die Aktion ist fehlgeschlagen.';
const localDate = (timezone: string) => new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(new Date());
const shortDate = (date: string) => date.slice(8) + '.' + date.slice(5, 7) + '.';

function googleEventMatchesBooking(event: GoogleCalendarEvent, booking: ConfirmedBooking, timezone: string) {
  if (booking.googleEventId && booking.googleEventId === event.id) return true;
  if (booking.title.trim().toLowerCase() !== (event.summary ?? '').trim().toLowerCase()) return false;
  const endDate = booking.endTime === '24:00' ? addDays(booking.date, 1) : booking.date;
  const endTime = booking.endTime === '24:00' ? '00:00' : booking.endTime;
  if (event.start.date && event.end.date) {
    return event.start.date === booking.date && event.end.date === endDate
      && booking.startTime === '00:00' && endTime === '00:00' && endDate !== booking.date;
  }
  const range = googleEventLocalRange(event, timezone);
  return range?.start === booking.date + ' ' + booking.startTime + ':00'
    && range.end === endDate + ' ' + endTime + ':00';
}

function formatGoogleEventRange(event: GoogleCalendarEvent, timezone: string) {
  if (event.start.date && event.end.date) {
    const lastDate = addDays(event.end.date, -1);
    const start = formatGermanDay(event.start.date);
    return (lastDate === event.start.date ? start : start + ' – ' + formatGermanDay(lastDate)) + ' · Ganztägig';
  }
  const range = googleEventLocalRange(event, timezone);
  if (!range || !event.start.dateTime || !event.end.dateTime) return '';
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone, dateStyle: 'medium', timeStyle: 'short',
  }).formatRange(new Date(event.start.dateTime), new Date(event.end.dateTime));
}

function weekNumber(monday: string) {
  const thursday = new Date(addDays(monday, 3) + 'T00:00:00Z');
  return Math.ceil(((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}

function showNotification(response: LinkResponseDoc, link: ShareLinkDoc) {
  const title = 'Neuer Terminvorschlag';
  const options = { body: response.participantName + ' · ' + link.title, tag: 'calendercoord-' + responseKey(response) };
  void (async () => {
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      if (registration?.active) await registration.showNotification(title, options);
      else new window.Notification(title, options);
    } catch {
      // Some mobile browsers require an installed service worker.
    }
  })();
}

function useAvailability(uid: string, setError: (message: string) => void) {
  const [days, setDays] = useState<AvailabilityDayDoc[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, DaySlots>>({});
  const [failed, setFailed] = useState<string[]>([]);
  const [pendingDates, setPendingDates] = useState<Set<string>>(() => new Set());
  const remote = useRef<Record<string, AvailabilityDayDoc>>({});
  const edits = useRef(new Map<string, DayEdit>());

  function clearSaved(date: string) {
    const edit = edits.current.get(date);
    const saved = remote.current[date]?.slots ?? {};
    if (!edit?.saved || Object.keys(saved).length !== Object.keys(edit.slots).length
      || !Object.entries(edit.slots).every(([time, state]) => saved[time] === state)) return;
    edits.current.delete(date);
    setDrafts(previous => {
      const next = { ...previous };
      delete next[date];
      return next;
    });
  }

  useEffect(() => subscribeAvailabilityDays(uid, values => {
    remote.current = Object.fromEntries(values.map(day => [day.date, day]));
    setDays(values);
    setLoaded(true);
    for (const date of edits.current.keys()) clearSaved(date);
  }, failure => setError(errorText(failure))), [uid, setError]);

  async function flush(date: string) {
    const edit = edits.current.get(date);
    if (!edit || edit.saving || edit.saved) return;
    window.clearTimeout(edit.timer);
    edit.timer = undefined;
    edit.saving = true;
    setFailed(previous => previous.filter(value => value !== date));
    try {
      await saveAvailabilityDay(uid, date, edit.slots);
      edit.saved = true;
      clearSaved(date);
      if (edits.current.get(date) === edit || !edits.current.has(date)) {
        setPendingDates(previous => {
          const next = new Set(previous);
          next.delete(date);
          return next;
        });
      }
    } catch (failure) {
      if (edits.current.get(date) === edit) {
        setFailed(previous => [...previous, date]);
        setError(errorText(failure));
      }
    } finally {
      edit.saving = false;
      const latest = edits.current.get(date);
      if (latest && latest !== edit) {
        latest.saving = false;
        if (latest.timer === undefined) void flush(date);
      }
    }
  }

  function queue(changes: Record<string, DaySlots>) {
    const dates = Object.keys(changes);
    if (!dates.length) return;
    for (const [date, slots] of Object.entries(changes)) {
      const previous = edits.current.get(date);
      window.clearTimeout(previous?.timer);
      const edit: DayEdit = { slots, saving: previous?.saving ?? false, saved: false };
      edit.timer = window.setTimeout(() => {
        edit.timer = undefined;
        void flush(date);
      }, 350);
      edits.current.set(date, edit);
    }
    setPendingDates(previous => new Set([...previous, ...dates]));
    setFailed(previous => previous.filter(date => !Object.hasOwn(changes, date)));
    setDrafts(current => ({ ...current, ...changes }));
  }

  return {
    days, loaded, drafts, failed, saving: pendingDates.size > 0, flush, queue,
    getSlots: (date: string) => edits.current.get(date)?.slots ?? remote.current[date]?.slots ?? {},
  };
}

export function HostDashboard({ profile, onSignOut }: HostDashboardProps) {
  const [tab, setTab] = useState<(typeof tabs)[number]['id']>('calendar');
  const [anchor, setAnchor] = useState(() => localDate(profile.timezone));
  const [dayStart, setDayStart] = useState(profile.defaultDayStart);
  const [dayEnd, setDayEnd] = useState(profile.defaultDayEnd);
  const [brush, setBrush] = useState<LinkOverrideState>('available');
  const [bookingMode, setBookingMode] = useState(false);
  const [calendarOptions, setCalendarOptions] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [links, setLinks] = useState<ShareLinkDoc[]>([]);
  const [rawResponses, setResponses] = useState<LinkResponseDoc[]>([]);
  const [bookings, setBookings] = useState<ConfirmedBooking[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [linkEditor, setLinkEditor] = useState<{ link: ShareLinkDoc | null; password?: string }>();
  const [editingLink, setEditingLink] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);
  const [bookingEditor, setBookingEditor] = useState<BookingEditor | null>(null);
  const [filter, setFilter] = useState('');
  const [overlayIds, setOverlayIds] = useState<Set<string>>(() => new Set());
  const [notificationPending, setNotificationPending] = useState(false);
  const notifications = Boolean(profile.browserNotificationsEnabled) && window.Notification?.permission === 'granted';
  const [agentPending, setAgentPending] = useState(false);
  const [loaded, setLoaded] = useState({ links: false, responses: false, bookings: false });
  const [token, setToken] = useState('');
  const [showGoogle, setShowGoogle] = useState(false);
  const [selectedGoogleEvent, setSelectedGoogleEvent] = useState<GoogleCalendarEvent | null>(null);
  const [revealedCodes, setRevealedCodes] = useState<Record<string, string | null>>({});
  const googleEventDialog = useRef<HTMLDialogElement>(null);
  const [calendarResult, setCalendarResult] = useState<{ key: string; events: GoogleCalendarEvent[] }>();
  const [calendarError, setCalendarError] = useState('');
  const [calendarPending, setCalendarPending] = useState(false);
  const [calendarRevision, setCalendarRevision] = useState(0);
  const availability = useAvailability(profile.uid, setError);
  const seen = useRef<Map<string, number> | null>(null);
  const liveLinks = useRef(new Map<string, ShareLinkDoc>());
  const notificationEnabled = useRef(notifications);
  const agentSync = useRef<Promise<void> | undefined>(undefined);
  const agentTimer = useRef<number | undefined>(undefined);
  const calendarIds = useRef(new Map<string, string>());
  const dates = useMemo(() => getWeekDates(anchor), [anchor]);
  const weekStart = dates[0];
  const weekEnd = dates[6];
  const calendarKey = token + '/' + weekStart + '/' + profile.timezone + '/' + calendarRevision;
  const googleEvents = calendarResult?.key === calendarKey ? calendarResult.events : undefined;
  const googleOverlayEvents = useMemo(() => googleEvents?.filter(event =>
    !bookings.some(booking => googleEventMatchesBooking(event, booking, profile.timezone)),
  ), [bookings, googleEvents, profile.timezone]);

  useEffect(() => {
    if (selectedGoogleEvent) googleEventDialog.current?.showModal();
  }, [selectedGoogleEvent]);

  useEffect(() => {
    notificationEnabled.current = notifications;
  }, [notifications]);

  useEffect(() => {
    seen.current = null;
    const onError = (failure: unknown) => setError(errorText(failure));
    const unsubscribe = [
      subscribeHostLinks(profile.uid, values => {
        liveLinks.current = new Map(values.map(link => [link.id, link]));
        setLinks(values);
        setLoaded(current => current.links ? current : { ...current, links: true });
      }, onError),
      subscribeHostAllResponses(profile.uid, values => {
        const previous = seen.current;
        seen.current = new Map(values.map(response => [responseKey(response), response.updatedAt.toMillis()]));
        setResponses(values);
        setLoaded(current => current.responses ? current : { ...current, responses: true });
        if (!previous || !notificationEnabled.current || window.Notification?.permission !== 'granted') return;
        for (const response of values) {
          const link = liveLinks.current.get(response.linkId);
          if (link?.notifyOnResponse && response.updatedAt.toMillis() > (previous.get(responseKey(response)) ?? -1)) {
            showNotification(response, link);
          }
        }
      }, onError),
      subscribeHostBookings(profile.uid, values => {
        setBookings(values);
        setLoaded(current => current.bookings ? current : { ...current, bookings: true });
      }, onError),
    ];
    return () => unsubscribe.forEach(stop => stop());
  }, [profile.uid]);

  useEffect(() => {
    if (!token || !showGoogle) return;
    let cancelled = false;
    fetchGoogleCalendarEvents(token, weekStart, weekEnd, profile.timezone).then(events => {
      if (!cancelled) {
        setCalendarError('');
        setCalendarResult({ key: calendarKey, events });
      }
    }).catch(() => {
      if (!cancelled) setCalendarError('Google-Termine konnten nicht geladen werden. Verbinde den Kalender erneut.');
    });
    return () => { cancelled = true; };
  }, [calendarKey, profile.timezone, showGoogle, token, weekStart, weekEnd]);

  const masterByDate = useMemo(() => Object.fromEntries(availability.days.map(day => [day.date, day])), [availability.days]);
  const availabilitySlots = useMemo(() => {
    const result: DaySlots = {};
    for (const date of dates) {
      const slots = availability.drafts[date] ?? masterByDate[date]?.slots ?? {};
      for (const [time, state] of Object.entries(slots)) result[makeSlotId(date, time)] = state;
    }
    return result;
  }, [dates, availability.drafts, masterByDate]);
  const bookedSlots = useMemo(() => new Set(bookings.flatMap(booking => booking.slots)), [bookings]);
  const linksById = useMemo(() => new Map(links.map(link => [link.id, link])), [links]);
  const responses = useMemo(() => rawResponses.filter(response => linksById.has(response.linkId)), [rawResponses, linksById]);
  const responsesByLink = useMemo(() => {
    const groups = new Map<string, LinkResponseDoc[]>();
    for (const response of responses) {
      const group = groups.get(response.linkId);
      if (group) group.push(response);
      else groups.set(response.linkId, [response]);
    }
    return groups;
  }, [responses]);
  const activeLinks = links.filter(link => link.status === 'active');
  const archivedLinks = links.filter(link => link.status === 'closed' || link.status === 'archived');
  const proposalLinks = activeLinks.filter(link => responsesByLink.has(link.id));
  const editorLinkId = bookingEditor?.booking?.linkId ?? bookingEditor?.response?.linkId;
  const editorLink = editorLinkId ? linksById.get(editorLinkId) : undefined;
  const editorResponses = editorLinkId ? responsesByLink.get(editorLinkId) : undefined;
  const editorResponse = bookingEditor?.response ?? editorResponses?.find(response => response.id === bookingEditor?.booking?.responseId);
  const editorMode = editorLink?.mode ?? editorResponse?.mode ?? editorResponses?.[0]?.mode;
  const unread = new Set(responses.filter(response => {
    const viewed = linksById.get(response.linkId)?.lastHostViewedAt;
    return !viewed || response.updatedAt.toMillis() > viewed.toMillis();
  }).map(responseKey));
  const overlays = useMemo<ProposalOverlayItem[]>(() => responses.filter(response =>
    overlayIds.has('link/' + response.linkId) || overlayIds.has(responseKey(response)),
  ).map(response => ({
    id: responseKey(response), label: response.participantName, color: response.color,
    linkTitle: linksById.get(response.linkId)?.title ?? '', linkId: response.linkId, responseId: response.id,
    slots: response.slots,
  })), [linksById, overlayIds, responses]);
  const payload = useMemo(() => ({ profile, availabilityDays: availability.days, bookings, links, responses }),
    [profile, availability.days, bookings, links, responses]);
  const agentData = useMemo(() => ({
    hostUid: profile.uid, hostDisplayName: profile.displayName, timezone: profile.timezone,
    ...buildHostCoordinationPayload(payload),
  }), [payload, profile.uid, profile.displayName, profile.timezone]);

  const agentDataReady = availability.loaded && loaded.links && loaded.responses && loaded.bookings;
  useEffect(() => {
    const activeToken = profile.agentFeedToken;
    if (!activeToken || agentPending || !agentDataReady) return;
    const timer = agentTimer.current = window.setTimeout(() => {
      const pending = saveAgentFeed(activeToken, agentData);
      agentSync.current = pending;
      void pending.catch(failure => setError(errorText(failure)));
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [profile.agentFeedToken, agentData, agentPending, agentDataReady]);

  function paintSlots(changes: Record<string, LinkOverrideState>) {
    const days: Record<string, DaySlots> = {};
    for (const [id, state] of Object.entries(changes)) {
      const slot = parseSlotId(id);
      if (!slot) continue;
      const slots = days[slot.date] ??= { ...availability.getSlots(slot.date) };
      if (state === 'neutral') delete slots[slot.time];
      else slots[slot.time] = state;
    }
    availability.queue(days);
  }

  function openCalendar(link: ShareLinkDoc, response?: LinkResponseDoc) {
    setOverlayIds(previous => {
      const next = new Set(previous);
      if (response) {
        next.delete('link/' + link.id);
        for (const item of responsesByLink.get(link.id) ?? []) next.delete(responseKey(item));
        next.add(responseKey(response));
      } else {
        next.add('link/' + link.id);
      }
      return next;
    });
    const slots = response?.slots ?? (responsesByLink.get(link.id) ?? []).flatMap(item => item.slots);
    const first = parseSlotId([...slots].sort()[0] ?? '');
    setAnchor(first?.date ?? link.startDate);
    setDayStart(current => current < link.dayStartTime ? current : link.dayStartTime);
    setDayEnd(current => current > link.dayEndTime ? current : link.dayEndTime);
    setBookingMode(false);
    setTab('calendar');
  }

  function toggleEvent(linkId: string, group: LinkResponseDoc[]) {
    setOverlayIds(previous => {
      const next = new Set(previous);
      const eventKey = 'link/' + linkId;
      if (next.has(eventKey) || group.some(response => next.has(responseKey(response)))) {
        next.delete(eventKey);
        for (const response of group) next.delete(responseKey(response));
      } else {
        next.add(eventKey);
      }
      return next;
    });
  }

  function togglePerson(group: LinkResponseDoc[], response: LinkResponseDoc) {
    setOverlayIds(previous => {
      const next = new Set(previous);
      const key = responseKey(response);
      if (next.delete('link/' + response.linkId)) {
        for (const other of group) next.add(responseKey(other));
      }
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  async function run(action: () => Promise<unknown>, message?: string) {
    setError('');
    setNotice('');
    try {
      await action();
      if (message) setNotice(message);
    } catch (failure) {
      setError(errorText(failure));
    }
  }

  async function toggleNotifications() {
    setNotificationPending(true);
    try {
      const next = !notifications && await window.Notification.requestPermission() === 'granted';
      await updateUserProfile(profile.uid, { browserNotificationsEnabled: next });
      if (!notifications && !next) setNotice('Browser-Mitteilungen wurden nicht erlaubt.');
    } finally {
      setNotificationPending(false);
    }
  }

  async function connectGoogle() {
    setCalendarPending(true);
    setCalendarError('');
    try {
      setToken(await requestGoogleCalendarToken());
      setShowGoogle(true);
      setCalendarRevision(value => value + 1);
    } catch (failure) {
      setCalendarError('Google Kalender konnte nicht verbunden werden. ' + errorText(failure));
    } finally {
      setCalendarPending(false);
    }
  }

  function closeGoogleEvent() {
    googleEventDialog.current?.close();
    setSelectedGoogleEvent(null);
  }

  function importSelectedGoogleEvent(state: 'unavailable' | 'maybe') {
    if (!selectedGoogleEvent) return;
    closeGoogleEvent();
    const changes: Record<string, LinkOverrideState> = {};
    for (const date of dates) {
      for (const time of times.slice(0, -1)) {
        if (googleEventCoversSlot(selectedGoogleEvent, date, time, profile.timezone)) {
          changes[makeSlotId(date, time)] = state;
        }
      }
    }
    paintSlots(changes);
    const label = state === 'unavailable' ? 'Belegt (Rot)' : 'Puffer (Gelb)';
    setNotice('„' + (selectedGoogleEvent.summary || 'Google-Termin') + '“ als ' + label + ' übernommen.');
  }

  function importGoogle() {
    if (!googleEvents) return;
    const changes: Record<string, DaySlots> = {};
    for (const date of dates) {
      const slots = { ...availability.getSlots(date) };
      let changed = false;
      for (const time of times.slice(0, -1)) {
        if (slots[time] !== 'unavailable' && googleEvents.some(event =>
          event.transparency !== 'transparent' && googleEventCoversSlot(event, date, time, profile.timezone))) {
          slots[time] = 'unavailable';
          changed = true;
        }
      }
      if (changed) changes[date] = slots;
    }
    availability.queue(changes);
  }

  async function saveBooking(draft: BookingDraft, calendar?: { description: string }) {
    setError('');
    setNotice('');
    const knownId = calendarIds.current.get(draft.id) ?? draft.googleEventId;
    const booking = { ...draft, googleEventId: knownId };
    const authorization = calendar && isGoogleCalendarConfigured
      ? (token ? Promise.resolve(token) : requestGoogleCalendarToken()).then(
        access => ({ access }), failure => ({ failure }),
      ) : undefined;
    await saveBookingAndSyncBusy(booking);
    if (!authorization || !calendar) {
      setNotice('Buchung gespeichert.');
      return;
    }
    try {
      const result = await authorization;
      if ('failure' in result) throw result.failure;
      const { access } = result;
      setToken(access);
      const eventData = { ...booking, description: calendar.description, timezone: profile.timezone };
      const event = knownId
        ? await updateGoogleCalendarEvent(access, knownId, eventData)
        : await createGoogleCalendarEvent(access, eventData);
      calendarIds.current.set(draft.id, event.id);
      if (event.id !== booking.googleEventId) await saveBookingAndSyncBusy({ ...booking, googleEventId: event.id });
      setCalendarRevision(value => value + 1);
      setNotice('Buchung gespeichert und mit Google Kalender synchronisiert.');
    } catch (failure) {
      setToken('');
      setError('Buchung gespeichert. Google Kalender konnte nicht synchronisiert werden. ' + errorText(failure));
    }
  }

  async function saveLink(draft: ShareLinkDraft, plainPassword?: string | null) {
    if (linkEditor?.link) {
      const { hostUid: _host, mode: _mode, ...changes } = draft;
      await updateShareLink(
        linkEditor.link.id,
        { ...changes, invitedGuestName: draft.invitedGuestName ?? '' },
        profile.uid,
        plainPassword,
      );
      setLinkEditor(undefined);
      setNotice('Link aktualisiert.');
      return;
    }
    const id = await createShareLink(draft, plainPassword);
    setLinkEditor(undefined);
    const url = window.location.origin + '/s/' + id;
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Link gespeichert und in die Zwischenablage kopiert.');
    } catch {
      setNotice('Link gespeichert.');
    }
  }

  async function changeAgentLink(enabled: boolean) {
    setAgentPending(true);
    window.clearTimeout(agentTimer.current);
    const previous = profile.agentFeedToken;
    const next = enabled ? createAgentToken() : null;
    try {
      await agentSync.current?.catch(() => undefined);
      if (next) await saveAgentFeed(next, agentData);
      try {
        await updateUserProfile(profile.uid, { agentFeedToken: next });
      } catch (failure) {
        if (next) await deleteAgentFeed(next);
        throw failure;
      }
      if (previous) {
        try {
          await deleteAgentFeed(previous);
        } catch (failure) {
          await updateUserProfile(profile.uid, { agentFeedToken: previous });
          if (next) await deleteAgentFeed(next);
          throw failure;
        }
      }
      setNotice(enabled ? 'Privater Agent-Link erstellt.' : 'Privater Agent-Link deaktiviert.');
    } finally {
      setAgentPending(false);
    }
  }

  function renderLink(link: ShareLinkDoc) {
    const group = responsesByLink.get(link.id) ?? [];
    const newCount = group.filter(response => unread.has(responseKey(response))).length;
    return <article key={link.id} className={panel + ' space-y-2 sm:space-y-3'}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{link.title}</h3>
        <span className={badge}>{modeLabel(link.mode)}</span>
        {link.passwordHash && (
          link.id in revealedCodes ? (
            <button type="button" onClick={() => setRevealedCodes(prev => { const next = { ...prev }; delete next[link.id]; return next; })}
              className="rounded-full bg-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-800 hover:bg-zinc-300" title="Klicken zum Ausblenden">
              {revealedCodes[link.id] ? `Code: ${revealedCodes[link.id]}` : 'Passwortgeschützt'}
            </button>
          ) : (
            <button type="button" onClick={() => void run(async () => {
              const code = await getLinkSecretPassword(profile.uid, link.id);
              setRevealedCodes(prev => ({ ...prev, [link.id]: code }));
            })} className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-700 underline decoration-dotted underline-offset-2 hover:bg-zinc-200">
              Code anzeigen
            </button>
          )
        )}
        {newCount > 0 && <span className={unreadBadge}>{newCount} Neu</span>}
      </div>
      <p className="text-sm text-zinc-600">{formatGermanDay(link.startDate)} – {formatGermanDay(link.endDate)} · {link.dayStartTime}–{link.dayEndTime} Uhr · {group.length} {group.length === 1 ? 'Antwort' : 'Antworten'}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button + ' max-w-full flex-wrap'} onClick={() => void run(
          () => navigator.clipboard.writeText(window.location.origin + '/s/' + link.id), 'Link kopiert.',
        )}>Link kopieren <span className="break-all font-mono text-xs font-normal text-zinc-500">/s/{link.id}</span></button>
        <button type="button" className={button} disabled={editingLink} onClick={() => void run(async () => {
          setEditingLink(true);
          try {
            const password = await getLinkSecretPassword(profile.uid, link.id);
            setLinkEditor({ link, password: password ?? undefined });
          } finally {
            setEditingLink(false);
          }
        })}>Bearbeiten</button>
        <button type="button" className={button} onClick={() => openCalendar(link)}>Im Kalender einblenden</button>
        <button type="button" className={button} onClick={() => void run(() => updateShareLink(link.id, { status: link.status === 'active' ? 'archived' : 'active' }))}>
          {link.status === 'active' ? 'Archivieren' : 'Wiederherstellen'}
        </button>
        <button type="button" className={button + ' text-rose-700'} onClick={() => setDeleteTarget(link.id)}>Löschen</button>
      </div>
      {deleteTarget === link.id && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-rose-50 p-3 text-sm text-rose-900">
        <span>Link „{link.title}“ endgültig löschen?</span>
        <button type="button" className="rounded-lg bg-rose-700 px-3 py-2 font-semibold text-white" onClick={() => void run(async () => {
          await deleteShareLink(link.id);
          setDeleteTarget(null);
        }, 'Link gelöscht.')}>Endgültig löschen</button>
        <button type="button" className={button} onClick={() => setDeleteTarget(null)}>Abbrechen</button>
      </div>}
    </article>;
  }

  return (
    <main className="mx-auto min-h-screen max-w-[96rem] space-y-2 bg-zinc-50 px-2 py-2 text-zinc-900 [color-scheme:light] sm:space-y-3 sm:px-6 sm:py-4">
      <header className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="flex shrink-0 items-center gap-1.5 text-lg font-bold tracking-tight sm:text-xl"><CalendarDays size={19} aria-hidden="true" /> Calendar-Coord</h1>
          <p className="hidden truncate text-sm text-zinc-600 sm:block">{profile.displayName || profile.email}</p>
        </div>
        <div className="flex shrink-0 gap-1">
          {typeof window.Notification === 'function' && <button type="button" className={iconButton + (notifications ? ' text-emerald-700' : '')}
            title={notifications ? 'Mitteilungen ausschalten' : 'Mitteilungen einschalten'}
            aria-label="Mitteilungen" disabled={notificationPending} aria-pressed={notifications} onClick={() => void run(toggleNotifications)}>
            <Bell size={16} aria-hidden="true" />
          </button>}
          <button type="button" className={iconButton + (agentOpen ? ' text-emerald-700' : '')} title="KI-Agent" aria-label="KI-Agent"
            aria-expanded={agentOpen} aria-controls="host-agent-panel" onClick={() => setAgentOpen(value => !value)}>
            <Bot size={17} aria-hidden="true" />
          </button>
          <button type="button" className={iconButton} title="Abmelden" aria-label="Abmelden" onClick={() => void run(onSignOut)}><LogOut size={16} aria-hidden="true" /></button>
        </div>
      </header>

      <nav aria-label="Dashboard" className="grid grid-cols-3 gap-1 rounded-xl bg-zinc-100 p-1 sm:inline-grid">
        {tabs.map(({ id, label, Icon }) => (
          <button key={id} type="button" aria-current={tab === id ? 'page' : undefined}
            className={`inline-flex items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-sm font-medium sm:px-3 ${tab === id ? 'bg-white text-emerald-800 shadow-sm' : 'text-zinc-600 hover:bg-white/60'}`} onClick={() => setTab(id)}>
            <Icon size={15} className="hidden shrink-0 sm:block" aria-hidden="true" /> {label} {id !== 'calendar' && unread.size > 0 && <span className={unreadBadge} aria-label={unread.size + ' ungelesene Antworten'}>{unread.size}</span>}
          </button>
        ))}
      </nav>

      <section id="host-agent-panel" aria-label="KI-Agent" className={panel} hidden={!agentOpen}>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} onClick={() => void run(() => navigator.clipboard.writeText(buildHostCoordinationPayload(payload).text), 'Klartext kopiert.')}>
            <Clipboard size={15} /> Klartext kopieren
          </button>
          <button type="button" className={button} onClick={() => void run(() => navigator.clipboard.writeText(buildHostCoordinationPayload(payload).json), 'JSON kopiert.')}>JSON kopieren</button>
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-200 px-2 py-1" role="group" aria-label="Privater Agent-Link">
            <span className="px-1 text-sm font-semibold">Privater Agent-Link</span>
            {profile.agentFeedToken ? <>
              <button type="button" className={button} disabled={agentPending} onClick={() => void run(
                () => navigator.clipboard.writeText(window.location.origin + '/agent/' + profile.agentFeedToken), 'Agent-Link kopiert.',
              )}>Agent-Link kopieren</button>
              <button type="button" className={button} disabled={agentPending} onClick={() => void run(() => changeAgentLink(true))}>Neu erzeugen</button>
              <button type="button" className={button} disabled={agentPending} onClick={() => void run(() => changeAgentLink(false))}>Deaktivieren</button>
            </> : <button type="button" className={button} disabled={agentPending} onClick={() => void run(() => changeAgentLink(true))}>Agent-Link erstellen</button>}
          </div>
        </div>
      </section>
      <AgentReadableSummary mode="host" {...payload} />

      {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      {availability.failed.length > 0 && <button type="button" className={button} onClick={() => void run(() => Promise.all(availability.failed.map(availability.flush)))}>Verfügbarkeit erneut speichern</button>}

      {tab === 'calendar' && (
        <section className="space-y-2" aria-label="Master-Kalender">
          <div className={panel + ' space-y-2'}>
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex items-center gap-0.5">
                <button type="button" title="Vorherige Woche" aria-label="Vorherige Woche" className="grid size-7 place-items-center rounded-lg hover:bg-zinc-100" onClick={() => setAnchor(addDays(weekStart, -7))}><ChevronLeft size={16} /></button>
                <h2 className="whitespace-nowrap text-xs font-semibold sm:text-sm">KW {weekNumber(weekStart)} · {shortDate(weekStart)}–{shortDate(weekEnd)}</h2>
                <button type="button" title="Nächste Woche" aria-label="Nächste Woche" className="grid size-7 place-items-center rounded-lg hover:bg-zinc-100" onClick={() => setAnchor(addDays(weekStart, 7))}><ChevronRight size={16} /></button>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" className={calendarAction + ' rounded-lg border border-zinc-200 hover:bg-zinc-50'} onClick={() => setAnchor(localDate(profile.timezone))}>Heute</button>
                <button type="button" className={calendarAction + ' rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50'} disabled={editingLink} onClick={() => setLinkEditor({ link: null })}><Plus size={14} aria-hidden="true" /> Neuer Link</button>
                <button type="button" className={calendarAction + ' rounded-lg border border-zinc-200 hover:bg-zinc-50'} aria-expanded={calendarOptions} aria-controls="master-calendar-options"
                  onClick={() => setCalendarOptions(value => !value)}>
                  Optionen {token && <span className="size-1.5 rounded-full bg-emerald-500" role="img" aria-label="Google Kalender verbunden" />}
                </button>
              </div>
            </div>
            {proposalLinks.length > 0 && <div className="flex items-center gap-1.5 overflow-x-auto py-0.5" role="group" aria-label="Vorschläge einblenden">
              <span className="shrink-0 text-xs font-medium text-zinc-600">Vorschläge:</span>
              {proposalLinks.map(link => {
                const all = overlayIds.has('link/' + link.id);
                const group = responsesByLink.get(link.id) ?? [];
                const anyActive = all || group.some(response => overlayIds.has(responseKey(response)));
                return <div key={link.id} className="flex shrink-0 items-center gap-1 border-r border-zinc-200 pr-1.5 last:border-0">
                  <button type="button" aria-pressed={anyActive}
                    className={`rounded-full px-2 py-1 text-xs font-semibold ${anyActive ? 'bg-emerald-700 text-white' : 'bg-zinc-100 hover:bg-zinc-200'}`}
                    onClick={() => toggleEvent(link.id, group)}>{link.title} <span className="opacity-80">({group.length})</span></button>
                  {group.map(response => {
                    const active = all || overlayIds.has(responseKey(response));
                    return <button type="button" key={response.id} aria-pressed={active}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-xs ${active ? 'border-emerald-400 bg-emerald-50' : 'border-zinc-200 hover:bg-zinc-50'}`}
                      onClick={() => togglePerson(group, response)}>
                      <span className="size-2 rounded-full" style={{ backgroundColor: response.color }} />{response.participantName}
                    </button>;
                  })}
                </div>;
              })}
            </div>}
            <div id="master-calendar-options" hidden={!calendarOptions} className="border-t border-zinc-100 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-sm">Von <select className={button} value={dayStart} onChange={event => setDayStart(event.target.value)}>
                  {times.filter(time => time < dayEnd).map(time => <option key={time}>{time}</option>)}
                </select></label>
                <label className="text-sm">Bis <select className={button} value={dayEnd} onChange={event => setDayEnd(event.target.value)}>
                  {times.filter(time => time > dayStart).map(time => <option key={time}>{time}</option>)}
                </select></label>
                <button type="button" className={button} onClick={() => {
                  const today = localDate(profile.timezone);
                  setBookingEditor({ slot: makeSlotId(dates.includes(today) ? today : weekStart, dayStart) });
                }}><Plus size={14} /> Termin direkt buchen</button>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Google Kalender">
                {isGoogleCalendarConfigured ? <>
                  {(!token || calendarError) && <button type="button" className={button} disabled={calendarPending} onClick={() => void connectGoogle()}>Google Kalender verbinden</button>}
                  {token && showGoogle && <button type="button" className={button} disabled={!googleEvents?.length} onClick={importGoogle}>Google-Termine als Rot übernehmen</button>}
                  {token && showGoogle && !googleEvents && !calendarError && <p role="status" className="text-sm text-zinc-600">Google-Termine werden geladen …</p>}
                  {calendarError && <p role="alert" className="text-sm text-rose-800">{calendarError}</p>}
                </> : <p className="text-sm text-zinc-600">Google Kalender ist noch nicht eingerichtet.</p>}
              </div>
            </div>
          </div>
          <div className="sticky top-0 z-40 flex h-[42px] items-center gap-1 rounded-xl border border-zinc-200 bg-white/95 px-2 shadow-sm backdrop-blur-sm">
            <div role="group" aria-label="Kalenderwerkzeuge" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto py-0.5">
              {brushes.map(item => (
                <button type="button" key={item.state} aria-pressed={!bookingMode && brush === item.state} onClick={() => { setBrush(item.state); setBookingMode(false); }}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full border border-zinc-200 px-2 py-1 text-xs font-medium ${!bookingMode && brush === item.state ? 'bg-zinc-100 ring-1 ring-zinc-700 ring-inset' : 'hover:bg-zinc-50'}`}>
                  <span className={`size-2 rounded-full ${item.color}`} />{item.label}
                </button>
              ))}
              <button type="button" className={`inline-flex shrink-0 items-center gap-0.5 rounded-full border border-zinc-200 px-2 py-1 text-xs font-medium ${bookingMode ? 'bg-emerald-700 text-white' : 'hover:bg-zinc-50'}`}
                aria-pressed={bookingMode} onClick={() => setBookingMode(value => !value)}><Plus size={12} aria-hidden="true" /> Termin</button>
              {token && <button type="button" aria-pressed={showGoogle} onClick={() => setShowGoogle(value => !value)}
                className={'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-xs font-medium ' + (showGoogle
                  ? 'border-indigo-300 bg-indigo-100 text-indigo-900 hover:bg-indigo-200'
                  : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50')}>
                Google
              </button>}
            </div>
            <span role="status" className="grid w-6 shrink-0 place-items-center">
              {availability.failed.length ? <AlertCircle size={15} className="text-rose-700" aria-hidden="true" />
                : availability.saving ? <LoaderCircle size={15} className="animate-spin text-zinc-600" aria-hidden="true" />
                  : <Check size={15} className="text-emerald-700" aria-hidden="true" />}
              <span className="sr-only">{availability.failed.length ? 'Speicherfehler' : availability.saving ? 'Speichert …' : 'Gespeichert'}</span>
            </span>
          </div>
          <TimeGrid dates={dates} dayStartTime={dayStart} dayEndTime={dayEnd} mode="master" timezone={profile.timezone} stickyTopOffset={42}
            availabilitySlots={availabilitySlots} bookedSlots={bookedSlots} bookings={bookings} activeBrush={brush}
            googleEvents={showGoogle ? googleOverlayEvents : undefined} proposalOverlays={overlays}
            onClickGoogleEvent={setSelectedGoogleEvent}
            bookingMode={bookingMode} onClickEmptySlotForBooking={slot => setBookingEditor({ slot })}
            onCommitHostBatch={paintSlots} onClickBooking={booking => setBookingEditor({ booking })}
            onClickProposalOverlay={(overlay, slot) => {
              const response = responses.find(item => responseKey(item) === overlay.id);
              if (response) setBookingEditor({ response, slot, linkTitle: overlay.linkTitle });
            }} />
        </section>
      )}

      {tab === 'links' && <section aria-labelledby="share-links-heading" className="space-y-2 sm:space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="share-links-heading" className="text-lg font-semibold">Aktive Links</h2>
          <button type="button" className={primary} disabled={editingLink} onClick={() => setLinkEditor({ link: null })}><Plus size={16} /> Neuer Link</button>
        </div>
        {!activeLinks.length && <p className={panel}>Keine aktiven Links.</p>}
        {activeLinks.map(renderLink)}
        <details className={panel}>
          <summary className="cursor-pointer font-semibold">Archiv ({archivedLinks.length})</summary>
          <div className="mt-3 space-y-3">
            {!archivedLinks.length && <p className="text-sm text-zinc-600">Keine archivierten Links.</p>}
            {archivedLinks.map(renderLink)}
          </div>
        </details>
      </section>}

      {tab === 'overview' && <section aria-label="Übersicht und Antworten" className="grid items-start gap-3 sm:gap-4 xl:grid-cols-[3fr_2fr]">
        <div className="min-w-0 space-y-2 sm:space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">Antworten</h2>
            <label className="flex min-w-0 items-center gap-2 text-sm">Terminlink
              <select className={button + ' min-w-0'} value={linksById.has(filter) ? filter : ''} onChange={event => setFilter(event.target.value)}>
                <option value="">Alle Links</option>
                {links.map(link => <option value={link.id} key={link.id}>{link.title}</option>)}
              </select>
            </label>
          </div>
          {(linksById.has(filter) ? links.filter(link => link.id === filter) : links).map(link => {
            const group = responsesByLink.get(link.id) ?? [];
            if (!group.length) return null;
            return <section key={link.id} className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{link.title}</h3>
                {group.some(response => unread.has(responseKey(response))) && <button type="button" className={button} onClick={() => void run(() => markLinkViewed(link.id))}>Als gelesen markieren</button>}
              </div>
              {group.map(response => {
                const proposedDates = [...new Set(response.slots.flatMap(id => parseSlotId(id)?.date ?? []))].sort();
                const ranges = Object.entries(buildRangesFromSlots(response.slots, proposedDates));
                const isUnread = unread.has(responseKey(response));
                const timestamp = response.updatedAt.toDate();
                return <article key={response.id} className={panel + ' space-y-2 ' + (isUnread ? 'ring-2 ring-amber-300 ring-inset' : '')}>
                  <header className="flex flex-wrap items-center gap-2">
                    <span className="size-2.5 rounded-full" style={{ backgroundColor: response.color }} />
                    <h4 className="font-semibold">{response.participantName}</h4>
                    <span className={badge}>{modeLabel(link.mode)}</span>
                    {isUnread && <span className={unreadBadge}>Neu</span>}
                    <time className="text-xs text-zinc-600" dateTime={timestamp.toISOString()}>{new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short', timeZone: profile.timezone }).format(timestamp)}</time>
                  </header>
                  {ranges.length ? <ul className="space-y-1 text-sm text-zinc-700">
                    {ranges.flatMap(([date, values]) => values.map(value => {
                      const slot = makeSlotId(date, value.slice(0, 5));
                      return <li key={slot}>
                        <button type="button" className="inline-flex flex-wrap items-center gap-2 rounded-md py-0.5 text-left hover:text-emerald-800"
                          onClick={() => setBookingEditor({ response, slot, linkTitle: link.title })}>
                          <span><strong>{formatGermanDay(date)}</strong> · {value} Uhr</span>
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-900">Festlegen</span>
                        </button>
                      </li>;
                    }))}
                  </ul> : <p className="text-sm text-zinc-600">Keine Zeit vorgeschlagen.</p>}
                  {response.note && <p className="whitespace-pre-wrap break-words rounded-lg bg-zinc-50 p-2 text-sm text-zinc-700">{response.note}</p>}
                  <button type="button" className={button} onClick={() => openCalendar(link, response)}>Im Kalender öffnen</button>
                </article>;
              })}
            </section>;
          })}
          {!(linksById.has(filter) ? responsesByLink.get(filter)?.length : responses.length) && <p className={panel}>Noch keine Antworten.</p>}
        </div>
        <div className="min-w-0 space-y-2 sm:space-y-3">
          <h2 className="text-lg font-semibold">Bestätigte Buchungen</h2>
          {!bookings.length && <p className={panel}>Noch keine bestätigten Buchungen.</p>}
          {bookings.map(booking => <article key={booking.id} className={panel + ' space-y-2'}>
            <h3 className="font-semibold">{booking.title}</h3>
            <p className="text-sm text-zinc-600">{formatGermanDay(booking.date)} · {booking.startTime}–{booking.endTime} Uhr{booking.participantName && ' · ' + booking.participantName}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={button} onClick={() => setBookingEditor({ booking })}>Bearbeiten / Dauer ändern</button>
              {booking.googleEventId ? <span className="text-sm font-medium text-emerald-800">In Google Kalender</span>
                : <button type="button" className={button} onClick={() => setBookingEditor({ booking, sync: true })}>In Google Kalender eintragen</button>}
            </div>
          </article>)}
        </div>
      </section>}

      {selectedGoogleEvent && <dialog ref={googleEventDialog} aria-labelledby="google-event-title" aria-describedby="google-event-prompt"
        onCancel={event => { event.preventDefault(); closeGoogleEvent(); }}
        className="m-auto w-[calc(100%-2rem)] max-w-md space-y-3 rounded-2xl border border-zinc-200 bg-white p-4 text-zinc-900 shadow-xl backdrop:bg-zinc-950/40 sm:p-5">
        <div>
          <h2 id="google-event-title" className="break-words text-lg font-semibold">{selectedGoogleEvent.summary || 'Google-Termin'}</h2>
          <p className="text-sm text-zinc-600">{formatGoogleEventRange(selectedGoogleEvent, profile.timezone)}</p>
        </div>
        <div id="google-event-prompt" className="space-y-1 text-sm">
          <p>Diesen Google-Termin in deine Calendar-Coord-Verfügbarkeit übernehmen?</p>
          <p className="text-zinc-600">Ändert nichts in deinem Google Kalender – du kannst die Felder danach frei weiterbearbeiten.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-lg bg-rose-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-rose-800"
            onClick={() => importSelectedGoogleEvent('unavailable')}>Als Belegt (Rot) übernehmen</button>
          <button type="button" className="rounded-lg bg-amber-100 px-3 py-1.5 text-sm font-semibold text-amber-900 hover:bg-amber-200"
            onClick={() => importSelectedGoogleEvent('maybe')}>Als Puffer (Gelb)</button>
          <button type="button" className={button} onClick={closeGoogleEvent}>Abbrechen</button>
        </div>
      </dialog>}
      {linkEditor && <LinkBuilderModal profile={profile} link={linkEditor.link} initialPassword={linkEditor.password} masterByDate={masterByDate}
        bookedSlots={bookedSlots} onSave={saveLink} onClose={() => setLinkEditor(undefined)} />}
      {bookingEditor && <ConfirmBookingModal hostUid={profile.uid} booking={bookingEditor.booking} response={editorResponse}
        groupResponses={editorResponses} linkMode={editorMode}
        initialSlotId={bookingEditor.slot} linkTitle={editorLink?.title ?? bookingEditor.linkTitle} googleConnected={Boolean(token)} syncOnOpen={bookingEditor.sync}
        initialCalendarDescription={(bookingEditor.booking as (ConfirmedBooking & { calendarDescription?: string }) | undefined)?.calendarDescription}
        onSave={saveBooking} onDelete={async booking => {
          await deleteBookingAndSyncBusy(profile.uid, booking.id);
          setNotice('Buchung gelöscht.');
        }} onClose={() => setBookingEditor(null)} />}
    </main>
  );
}
