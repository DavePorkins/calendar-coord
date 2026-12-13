import type { User } from 'firebase/auth';
import {
  collection, collectionGroup, deleteDoc, deleteField, doc, documentId, getDoc, limit, onSnapshot,
  orderBy, query, runTransaction, serverTimestamp, setDoc, updateDoc, where, writeBatch,
} from 'firebase/firestore';
import type { DocumentReference, FirestoreError, Query } from 'firebase/firestore';
import { createAgentToken, createLinkId, createResponseId } from './crypto';
import { db } from './firebase';
import { expandRangeToSlots } from './time';
import type {
  AgentFeedDoc, AvailabilityDayDoc, AvailabilityState, BookingDraft, ConfirmedBooking, LinkResponseDoc,
  PublicBusyDayDoc, ResponseConfirmation, ShareLinkDoc, ShareLinkDraft, UserProfile,
} from './types';

type Listener<T> = (value: T) => void;
type ErrorListener = (error: FirestoreError) => void;
type UserPreferences = Partial<Pick<UserProfile,
  'timezone' | 'defaultDayStart' | 'defaultDayEnd' | 'emailNotificationsEnabled' | 'notificationEmail'
  | 'browserNotificationsEnabled' | 'agentFeedToken'>>;

function database() {
  if (!db) throw new Error('Firebase ist nicht konfiguriert.');
  return db;
}

const userDoc = (uid: string) => doc(database(), 'users', uid);
const linkDoc = (id: string) => doc(database(), 'shareLinks', id);
const linkSecretDoc = (uid: string, linkId: string) => doc(userDoc(uid), 'linkSecrets', linkId);
const agentFeedDoc = (token: string) => doc(database(), 'agentFeeds', token);
const responseDoc = (linkId: string, responseId: string) => doc(linkDoc(linkId), 'responses', responseId);
const busyDays = (hostUid: string) => collection(database(), 'publicBusy', hostUid, 'days');

function watchDoc<T>(ref: DocumentReference, listener: Listener<T | null>, onError?: ErrorListener) {
  return onSnapshot(ref, snapshot => {
    listener(snapshot.exists() ? snapshot.data({ serverTimestamps: 'estimate' }) as T : null);
  }, onError);
}

function watchQuery<T>(ref: Query, listener: Listener<T[]>, onError?: ErrorListener) {
  return onSnapshot(ref, snapshot => {
    listener(snapshot.docs.map(item => item.data({ serverTimestamps: 'estimate' }) as T));
  }, onError);
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const ref = userDoc(user.uid);
  await runTransaction(database(), async transaction => {
    const snapshot = await transaction.get(ref);
    const identity = {
      uid: user.uid,
      email: user.email ?? '',
      displayName: user.displayName ?? '',
      photoURL: user.photoURL,
    };
    if (snapshot.exists()) {
      if (Object.entries(identity).some(([key, value]) => snapshot.get(key) !== value)) {
        transaction.update(ref, { ...identity, updatedAt: serverTimestamp() });
      }
      return;
    }
    transaction.set(ref, {
      ...identity,
      timezone: 'Europe/Berlin',
      defaultDayStart: '08:00',
      defaultDayEnd: '22:00',
      emailNotificationsEnabled: false,
      notificationEmail: identity.email,
      updatedAt: serverTimestamp(),
    });
  });
  return (await getDoc(ref)).data({ serverTimestamps: 'estimate' }) as UserProfile;
}

export function updateUserProfile(uid: string, changes: UserPreferences) {
  return updateDoc(userDoc(uid), { ...changes, updatedAt: serverTimestamp() });
}

export function subscribeUserProfile(uid: string, listener: Listener<UserProfile | null>, onError?: ErrorListener) {
  return watchDoc(userDoc(uid), listener, onError);
}

export function subscribeAvailabilityDays(uid: string, listener: Listener<AvailabilityDayDoc[]>, onError?: ErrorListener) {
  return watchQuery(collection(userDoc(uid), 'availabilityDays'), listener, onError);
}

export function saveAvailabilityDay(uid: string, date: string, slots: Record<string, AvailabilityState>) {
  return setDoc(doc(userDoc(uid), 'availabilityDays', date), { date, slots, updatedAt: serverTimestamp() });
}

export function subscribeHostLinks(uid: string, listener: Listener<ShareLinkDoc[]>, onError?: ErrorListener) {
  const links = query(collection(database(), 'shareLinks'), where('hostUid', '==', uid));
  return watchQuery<ShareLinkDoc>(links, values => {
    listener(values.sort((a, b) => b.updatedAt.toMillis() - a.updatedAt.toMillis()));
  }, onError);
}

export async function createShareLink(draft: ShareLinkDraft, plainPassword?: string | null): Promise<string> {
  const baseId = createLinkId(draft.title);
  return runTransaction(database(), async transaction => {
    let id = baseId;
    let ref = linkDoc(id);
    while ((await transaction.get(ref)).exists()) {
      id = `${baseId}-${createAgentToken().slice(0, 6)}`;
      ref = linkDoc(id);
    }
    transaction.set(ref, {
      ...draft, id, lastHostViewedAt: null, createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    if (plainPassword) {
      transaction.set(linkSecretDoc(draft.hostUid, id), { password: plainPassword, updatedAt: serverTimestamp() });
    }
    return id;
  });
}

export function updateShareLink(
  id: string,
  changes: Partial<Omit<ShareLinkDraft, 'hostUid' | 'mode'>>,
  hostUid?: string,
  plainPassword?: string | null,
) {
  const cleaned: Record<string, unknown> = { ...changes, updatedAt: serverTimestamp() };
  if ('invitedGuestName' in changes && !changes.invitedGuestName) {
    cleaned.invitedGuestName = deleteField();
  }
  if (!hostUid || plainPassword === undefined) return updateDoc(linkDoc(id), cleaned);

  const batch = writeBatch(database());
  const secret = linkSecretDoc(hostUid, id);
  batch.update(linkDoc(id), cleaned);
  if (plainPassword) {
    batch.set(secret, { password: plainPassword, updatedAt: serverTimestamp() });
  } else {
    batch.delete(secret);
  }
  return batch.commit();
}

export async function getLinkSecretPassword(uid: string, linkId: string): Promise<string | null> {
  return (await getDoc(linkSecretDoc(uid, linkId))).get('password') ?? null;
}

export function deleteLinkSecret(uid: string, linkId: string): Promise<void> {
  return deleteDoc(linkSecretDoc(uid, linkId));
}

export function saveAgentFeed(token: string, data: Omit<AgentFeedDoc, 'token' | 'updatedAt'>): Promise<void> {
  return setDoc(agentFeedDoc(token), { ...data, token, updatedAt: serverTimestamp() });
}

export function deleteAgentFeed(token: string): Promise<void> {
  return deleteDoc(agentFeedDoc(token));
}

export function subscribeAgentFeed(token: string, listener: Listener<AgentFeedDoc | null>, onError?: ErrorListener) {
  return watchDoc(agentFeedDoc(token), listener, onError);
}

export function deleteShareLink(id: string) {
  return deleteDoc(linkDoc(id));
}

export function markLinkViewed(id: string) {
  return updateDoc(linkDoc(id), { lastHostViewedAt: serverTimestamp() });
}

export function subscribeShareLinkById(id: string, listener: Listener<ShareLinkDoc | null>, onError?: ErrorListener) {
  return watchDoc(linkDoc(id), listener, onError);
}

export function subscribeLinkResponses(linkId: string, listener: Listener<LinkResponseDoc[]>, onError?: ErrorListener) {
  const responses = query(collection(linkDoc(linkId), 'responses'), orderBy('updatedAt', 'desc'), limit(50));
  return watchQuery(responses, listener, onError);
}

export function subscribeHostAllResponses(uid: string, listener: Listener<LinkResponseDoc[]>, onError?: ErrorListener) {
  const responses = query(collectionGroup(database(), 'responses'), where('hostUid', '==', uid), orderBy('updatedAt', 'desc'));
  return watchQuery(responses, listener, onError);
}

export function subscribeSingleResponse(linkId: string, responseId: string, listener: Listener<LinkResponseDoc | null>, onError?: ErrorListener) {
  return watchDoc(responseDoc(linkId, responseId), listener, onError);
}

type ResponseProfile = Pick<LinkResponseDoc, 'participantName' | 'color' | 'note'>;

export async function createResponse(
  link: Pick<ShareLinkDoc, 'id' | 'hostUid' | 'mode'>,
  profile: ResponseProfile,
  slots: string[] = [],
  responseId = createResponseId(),
): Promise<string> {
  await setDoc(responseDoc(link.id, responseId), {
    ...profile,
    id: responseId,
    linkId: link.id,
    hostUid: link.hostUid,
    mode: link.mode,
    slots: [...new Set(slots)],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  return responseId;
}

export function updateResponseSlots(linkId: string, responseId: string, slots: string[]) {
  return updateDoc(responseDoc(linkId, responseId), { slots: [...new Set(slots)], updatedAt: serverTimestamp() });
}

export function updateResponseProfile(linkId: string, responseId: string, profile: Partial<ResponseProfile>) {
  return updateDoc(responseDoc(linkId, responseId), { ...profile, updatedAt: serverTimestamp() });
}

export function deleteResponse(linkId: string, responseId: string) {
  return deleteDoc(responseDoc(linkId, responseId));
}

export function subscribeHostBookings(uid: string, listener: Listener<ConfirmedBooking[]>, onError?: ErrorListener) {
  return watchQuery(query(collection(userDoc(uid), 'bookings'), orderBy('date')), listener, onError);
}

export function saveBookingAndSyncBusy(booking: BookingDraft) {
  const slots = expandRangeToSlots(booking.date, booking.startTime, booking.endTime);
  if (!slots.length) throw new RangeError('Das Ende muss nach dem Beginn liegen.');
  return syncBooking(booking.hostUid, booking.id, { ...booking, slots });
}

export function deleteBookingAndSyncBusy(uid: string, bookingId: string) {
  return syncBooking(uid, bookingId, null);
}

function syncBooking(uid: string, bookingId: string, booking: Omit<ConfirmedBooking, 'createdAt' | 'updatedAt'> | null) {
  const user = userDoc(uid);
  const ref = doc(user, 'bookings', bookingId);
  return runTransaction(database(), async transaction => {
    const previous = await transaction.get(ref);
    const dates = new Set<string>();
    if (previous.exists()) dates.add(previous.get('date'));
    if (booking) dates.add(booking.date);

    const responseRefs = new Map<string, DocumentReference>();
    const oldLinkId = previous.get('linkId') as string | null | undefined;
    const oldIds = new Set<string>(
      Array.isArray(previous.get('confirmedResponseIds'))
        ? (previous.get('confirmedResponseIds') as string[])
        : previous.get('responseId')
          ? [previous.get('responseId') as string]
          : [],
    );
    if (oldLinkId) {
      for (const id of oldIds) {
        const oldResponse = responseDoc(oldLinkId, id);
        responseRefs.set(oldResponse.path, oldResponse);
      }
    }
    const newTargetPaths = new Set<string>();
    const newIds = booking?.confirmedResponseIds?.length
      ? booking.confirmedResponseIds
      : booking?.responseId
        ? [booking.responseId]
        : [];
    if (booking?.linkId) {
      for (const id of newIds) {
        const refDoc = responseDoc(booking.linkId, id);
        responseRefs.set(refDoc.path, refDoc);
        newTargetPaths.add(refDoc.path);
      }
    }

    const responses = await Promise.all([...responseRefs.values()].map(async response => {
      try {
        return await transaction.get(response);
      } catch (error) {
        // A missing response under an inactive or deleted link cannot be read by the host.
        if (!(error instanceof Error) || (error as FirestoreError).code !== 'permission-denied') throw error;
        const link = await transaction.get(response.parent.parent!);
        if (!link.exists() || (link.get('hostUid') === uid && link.get('status') !== 'active')) return null;
        throw error;
      }
    }));

    // Every edit for a given day reads and writes the same private document,
    // so Firestore retries concurrently edited days before publishing the union.
    const days = await Promise.all([...dates].map(async date => {
      const dayRef = doc(user, 'bookingDays', date);
      const snapshot = await transaction.get(dayRef);
      const bookings = new Map<string, string[]>(Object.entries(snapshot.get('bookings') ?? {}));
      bookings.delete(bookingId);
      if (booking?.date === date) bookings.set(bookingId, booking.slots);
      return { date, dayRef, bookings };
    }));

    for (const response of responses) {
      if (!response?.exists()) continue;
      const existing: ResponseConfirmation[] = response.get('confirmedBookings') ?? [];
      const confirmedBookings = existing.filter(item => item.bookingId !== bookingId);
      if (booking && newTargetPaths.has(response.ref.path)) {
        const { title, date, startTime, endTime, slots, guestMessage } = booking;
        confirmedBookings.push({
          bookingId, title, date, startTime, endTime, slots,
          ...(guestMessage?.trim() ? { message: guestMessage.trim() } : {}),
        });
      } else if (confirmedBookings.length === existing.length) {
        continue;
      }
      transaction.update(response.ref, { confirmedBookings });
    }

    for (const { date, dayRef, bookings } of days) {
      const publicRef = doc(busyDays(uid), date);
      if (bookings.size === 0) {
        transaction.delete(dayRef);
        transaction.delete(publicRef);
      } else {
        const bookedSlots = [...new Set([...bookings.values()].flat())].sort();
        transaction.set(dayRef, { bookings: Object.fromEntries(bookings) });
        transaction.set(publicRef, { date, bookedSlots });
      }
    }

    if (booking) {
      const cleanBooking = Object.fromEntries(
        Object.entries(booking).filter(([, value]) => value !== undefined),
      );
      transaction.set(ref, {
        ...cleanBooking,
        createdAt: previous.exists() ? previous.get('createdAt') : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (previous.exists()) {
      transaction.delete(ref);
    }
  });
}

export function subscribePublicBusyDays(
  hostUid: string,
  startDate: string,
  endDate: string,
  listener: Listener<PublicBusyDayDoc[]>,
  onError?: ErrorListener,
) {
  const days = query(busyDays(hostUid), where(documentId(), '>=', startDate), where(documentId(), '<=', endDate));
  return watchQuery(days, listener, onError);
}
