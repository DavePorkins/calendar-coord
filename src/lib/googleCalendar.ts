import { addDays, expandRangeToSlots } from './time';
import type { ConfirmedBooking, GoogleCalendarEvent } from './types';

const clientId = import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID?.trim();
const scope = 'https://www.googleapis.com/auth/calendar.events';
const eventsUrl = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const defaultTimezone = 'Europe/Berlin';

type TokenResponse = { access_token?: string; error?: string; error_description?: string };
type TokenOptions = {
  client_id: string;
  scope: string;
  callback: (response: TokenResponse) => void;
  error_callback: (error: { type: string; message?: string }) => void;
};
type GISWindow = Window & {
  google?: { accounts?: { oauth2?: {
    initTokenClient: (options: TokenOptions) => { requestAccessToken: () => void };
  } } };
};

export const isGoogleCalendarConfigured = Boolean(clientId);

export function requestGoogleCalendarToken(): Promise<string> {
  return new Promise((resolve, reject) => {
    const gis = typeof window !== 'undefined' ? (window as GISWindow).google?.accounts?.oauth2 : undefined;
    if (!clientId || !gis) {
      reject(new Error('Google Identity Services ist noch nicht verfügbar oder nicht konfiguriert.'));
      return;
    }
    const tokenClient = gis.initTokenClient({
      client_id: clientId,
      scope,
      callback: response => {
        if (response.access_token) resolve(response.access_token);
        else reject(new Error(response.error_description ?? response.error ?? 'Kein Zugriffstoken erhalten.'));
      },
      error_callback: error => reject(new Error(error.message ?? error.type)),
    });
    tokenClient.requestAccessToken();
  });
}

async function calendarRequest<T>(accessToken: string, url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Authorization', 'Bearer ' + accessToken);
  if (init?.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? 'Google Kalender: HTTP ' + response.status);
  }
  return response.json() as Promise<T>;
}

function midnightUtc(date: string, timezone: string): string {
  const wallTime = Date.parse(date + 'T00:00:00Z');
  const formatter = new Intl.DateTimeFormat('en', { timeZone: timezone, timeZoneName: 'longOffset' });
  let instant = wallTime;
  for (let attempt = 0; attempt < 3; attempt++) {
    const offset = formatter.formatToParts(instant).find(part => part.type === 'timeZoneName')?.value;
    const match = offset?.match(/^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (!match) return new Date(wallTime).toISOString();
    const seconds = Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0);
    const adjusted = wallTime - (match[1] === '-' ? -1 : 1) * seconds * 1000;
    if (adjusted === instant) break;
    instant = adjusted;
  }
  return new Date(instant).toISOString();
}

export async function fetchGoogleCalendarEvents(
  accessToken: string, startDate: string, endDate: string, timezone = defaultTimezone,
): Promise<GoogleCalendarEvent[]> {
  const lastDay = addDays(endDate, 1);
  addDays(startDate, 0);
  if (startDate > endDate) return [];
  const params = new URLSearchParams({
    timeMin: midnightUtc(startDate, timezone),
    timeMax: midnightUtc(lastDay, timezone),
    timeZone: timezone,
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: '250',
  });
  const events: GoogleCalendarEvent[] = [];
  let pageToken: string | undefined;
  do {
    if (pageToken) params.set('pageToken', pageToken);
    const page = await calendarRequest<{ items?: GoogleCalendarEvent[]; nextPageToken?: string }>(
      accessToken, eventsUrl + '?' + params,
    );
    events.push(...(page.items ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return events;
}

export type CalendarBooking = Pick<ConfirmedBooking, 'date' | 'startTime' | 'endTime' | 'title'> & {
  description?: string;
  timezone?: string;
};

function eventBody(booking: CalendarBooking) {
  const { date, startTime, endTime, title, description, timezone = defaultTimezone } = booking;
  if (!expandRangeToSlots(date, startTime, endTime).length) {
    throw new RangeError('Das Ende muss nach dem Beginn liegen.');
  }
  const endsAtMidnight = endTime === '24:00';
  return JSON.stringify({
    summary: title,
    description,
    start: { dateTime: date + 'T' + startTime + ':00', timeZone: timezone },
    end: {
      dateTime: (endsAtMidnight ? addDays(date, 1) + 'T00:00' : date + 'T' + endTime) + ':00',
      timeZone: timezone,
    },
  });
}

export function createGoogleCalendarEvent(accessToken: string, booking: CalendarBooking) {
  return calendarRequest<GoogleCalendarEvent>(accessToken, eventsUrl, { method: 'POST', body: eventBody(booking) });
}

export function updateGoogleCalendarEvent(accessToken: string, eventId: string, booking: CalendarBooking) {
  return calendarRequest<GoogleCalendarEvent>(accessToken, eventsUrl + '/' + encodeURIComponent(eventId), {
    method: 'PATCH', body: eventBody(booking),
  });
}
