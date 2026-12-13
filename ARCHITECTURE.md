# CalenderCoord – Architecture & Product Specification

## 1. Goal
An on-demand personal scheduling & availability coordinator built with **React 19 + TypeScript + Vite + Tailwind CSS v4 + Firebase (Auth, Firestore, Hosting)**, running 100% on the **Firebase Spark Free Tier** (no paid Cloud Functions required).

Inspired by the clean drag-to-paint UI of `wg-casting-lessingstr-45-13-12-2026-18-03-11`, expanded into a full personal scheduling hub with:
- Host authentication (Google Login)
- Private Master Calendar with **15-minute slots** and **3-state traffic-light availability** (Green = available, Yellow = buffer/commute/maybe, Red = unavailable)
- Optional **Google Calendar integration** (client-side OAuth: toggle read-only calendar overlay + "Add to Calendar" on confirmed bookings)
- On-demand **Share Links** in two modes (`private_1to1` & `shared_group`) with a **Live Guest Preview Editor** (crop daily hours + link-specific availability overrides)
- **Proposal → Host Confirmation workflow**: guests mark all possible windows; host compares multiple link/person overlays simultaneously on top of their Master Calendar and confirms concrete bookings, which immediately block those slots anonymously across all active links in real time
- **Unread / Activity highlights** in the Host Overview + optional notification preference per link
- **Always-on Agent Readiness**: structured JSON + semantic HTML + clean ARIA/`data-*` attributes on both guest links (privacy-preserving) and host overview (multi-person coordination export)
- **Responsive Mobile & Desktop Grid**: horizontal scrolling when day columns/lanes grow + smooth vertical scrolling for full-day visibility

---

## 2. Routes
- `/` — Host Dashboard (requires Google Sign-In; shows clean landing/login screen when signed out)
  - Tabs / Views:
    1. **Master-Kalender** (15-min drag-to-paint grid, week/date navigation, Google Calendar overlay toggle, Link/Person Proposal Overlay toggles, click/select to confirm booking + "Add to Calendar")
    2. **Links & Vorschau** (list of all created links with unread badges, copy link, edit/reopen in Preview Editor, close/reopen/delete, "Neuer Link" wizard)
    3. **Übersicht / Antworten** (clear-text activity & response list across all links, unread highlights, mark as seen, confirm concrete slot modal, "Für KI-Agent kopieren" JSON/text export)
- `/s/:linkId` — Public Guest View (no login required; optional passcode gate if link has a password)

---

## 3. Firestore Data Model (Spark Free Tier, Zero PII Leaks)

### `/users/{uid}`
Host preferences & profile.
```ts
interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  timezone: string; // default 'Europe/Berlin'
  defaultDayStart: string; // e.g. '08:00'
  defaultDayEnd: string; // e.g. '22:00'
  emailNotificationsEnabled: boolean;
  notificationEmail: string;
  updatedAt: Timestamp;
}
```

### `/users/{uid}/availabilityDays/{dateIso}` (`dateIso`: `YYYY-MM-DD`)
Host's private Master Calendar availability per day (15-min slot keys like `"09:00"`, `"09:15"`, ..., `"23:45"`).
```ts
type AvailabilityState = 'available' | 'maybe' | 'unavailable'; // Green | Yellow | Red

interface AvailabilityDayDoc {
  date: string; // 'YYYY-MM-DD'
  slots: Record<string, AvailabilityState>; // key = 'HH:mm'
  updatedAt: Timestamp;
}
```

### `/users/{uid}/bookings/{bookingId}`
Confirmed bookings created by the host (from guest proposals or manually).
```ts
interface ConfirmedBooking {
  id: string;
  hostUid: string;
  date: string; // 'YYYY-MM-DD'
  startTime: string; // 'HH:mm'
  endTime: string; // 'HH:mm'
  slots: string[]; // ['YYYY-MM-DD_HH:mm', ...]
  title: string;
  participantName: string;
  linkId: string | null;
  responseId: string | null;
  googleEventId: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

### `/publicBusy/{hostUid}/days/{dateIso}`
Anonymized confirmed busy slots ONLY — **no names, no titles, no PII**.
Updated by host client whenever a booking is confirmed/modified/deleted.
Subscribed to in real time by all active guest links for `[startDate..endDate]`.
```ts
interface PublicBusyDayDoc {
  date: string; // 'YYYY-MM-DD'
  bookedSlots: string[]; // ['YYYY-MM-DD_HH:mm', ...]
  updatedAt: Timestamp;
}
```

### `/shareLinks/{linkId}`
Curated on-demand share links. Strictly writable only by the host (`hostUid == request.auth.uid`).
Guests can `get` by exact `linkId` (capability URL), never `list`.
```ts
type ShareLinkMode = 'private_1to1' | 'shared_group';
type LinkOverrideState = 'available' | 'maybe' | 'unavailable' | 'neutral';

interface ShareLinkDoc {
  id: string;
  hostUid: string;
  hostDisplayName: string;
  title: string;
  description: string;
  mode: ShareLinkMode;
  status: 'active' | 'closed';
  startDate: string; // 'YYYY-MM-DD'
  endDate: string; // 'YYYY-MM-DD'
  dayStartTime: string; // 'HH:mm' (cropped start, e.g. '12:00')
  dayEndTime: string; // 'HH:mm' (cropped end, e.g. '20:00')
  slotDurationMinutes: 15;
  passwordHash: string | null; // SHA-256 hex if protected, else null
  notifyOnResponse: boolean;
  /**
   * Link-specific manual overrides on top of Master Calendar (key = 'YYYY-MM-DD_HH:mm').
   */
  overrides: Record<string, LinkOverrideState>;
  /**
   * Effective curated slots exposed to guests for [startDate..endDate] & [dayStartTime..dayEndTime].
   * Recomputed from Master Calendar + overrides whenever saved or synced.
   */
  curatedSlots: Record<string, AvailabilityState>;
  lastHostViewedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

### `/shareLinks/{linkId}/responses/{responseId}`
Guest availability proposals.
```ts
interface LinkResponseDoc {
  id: string;
  linkId: string;
  hostUid: string;
  mode: ShareLinkMode;
  participantName: string;
  color: string; // '#RRGGBB'
  note: string; // optional guest comment (max 300 chars)
  slots: string[]; // ['YYYY-MM-DD_HH:mm', ...]
  createdAt: Timestamp;
  updatedAt: Timestamp;
}
```

### Privacy & Security Rules Summary
- Default deny everywhere.
- `/users/{uid}/**`: only `request.auth.uid == uid`.
- `/publicBusy/{hostUid}/days/{dateIso}`: public `read` (contains ONLY slot IDs), host-only `write`.
- `/shareLinks/{linkId}`: public `get` (only if `linkId` is valid), host-only `list`/`create`/`update`/`delete`.
- `/shareLinks/{linkId}/responses/{responseId}`:
  - Host (`request.auth.uid == resource.data.hostUid`) can `get`, `list`, `update`, `delete` (including via `collectionGroup('responses')` with `where('hostUid', '==', uid)`!).
  - Guest on `shared_group` link (status `'active'`): can `get`, bounded `list`, `create`, `update`, `delete` with strict schema validation.
  - Guest on `private_1to1` link (status `'active'`): can `create`, and `get`/`update`/`delete` by exact `responseId` (their own localStorage UUID), **NEVER `list`** other guests' responses!

---

## 4. Google Calendar Integration (Client-Side OAuth, Free Tier)
- Uses Google Identity Services (GIS) token client (`https://accounts.google.com/gsi/client`) with scope `https://www.googleapis.com/auth/calendar.events`.
- Host clicks "Google Kalender verbinden" in Master Calendar -> receives short-lived access token in memory.
- **Read Overlay**: fetches events via `GET https://www.googleapis.com/calendar/v3/calendars/primary/events` for the visible date range; displays them as toggleable semi-transparent overlay cards on the 15-min grid, plus a one-click "Als Rot übernehmen" action.
- **Add to Calendar**: when confirming (or on any confirmed booking), opens a dialog with editable Title, Date, Start/End time, Description -> `POST https://www.googleapis.com/calendar/v3/calendars/primary/events` and saves `googleEventId` on the booking document.
- Requires an OAuth Client ID (`VITE_GOOGLE_OAUTH_CLIENT_ID`) configured in the new Firebase/Google Cloud project.

---

## 5. Always-On Agent Readiness
- **Guest page (`/s/:linkId`)**:
  - Always renders `<section className="sr-only">` semantic summary + `<script id="calendercoord-schedule-json" type="application/json">` with:
    - Link metadata (title, description, timezone, date range, cropped hours, slotDurationMinutes: 15, mode)
    - Effective free (`available`), buffer (`maybe`), unavailable (`unavailable`), and anonymously confirmed (`booked`) time ranges
    - For `shared_group`: participant ranges; for `private_1to1`: **never** exposes other guests' names/proposals
    - Clean `data-slot`, `data-state`, `aria-label` attributes on grid cells so browser-based agents can both inspect and interact
- **Host Overview**:
  - Dedicated **"Für KI-Agent kopieren" (JSON + Klartext)** button + embedded `<script id="calendercoord-host-coordination-json" type="application/json">` containing Master Calendar availability, confirmed bookings, and all active links + participant proposals — enabling the host's AI agent to solve multi-person scheduling puzzles immediately.

---

## 6. Codebase Structure (Root: `C:\Users\Splat\Documents\CalenderCoord`)
- Keep `wg-casting-lessingstr-45-13-12-2026-18-03-11/` untouched as reference (gitignored).
- New app directly at workspace root:
  - `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`
  - `firebase.json`, `.firebaserc`, `firestore.rules`, `firestore.indexes.json`
  - `src/lib/firebase.ts` — Firebase init (Auth + Firestore)
  - `src/lib/time.ts` — 15-min slot utilities, date range generation, range merging, formatting
  - `src/lib/types.ts` — Shared TypeScript interfaces
  - `src/lib/crypto.ts` — SHA-256 hashing for optional link passwords & random ID generators
  - `src/lib/googleCalendar.ts` — GIS OAuth & Google Calendar REST client (list events, create event)
  - `src/lib/firestoreApi.ts` — Typed Firestore subscriptions & mutations (availability, links, responses, bookings, publicBusy)
  - `src/hooks/useAuth.ts` — Host Google Auth state
  - `src/components/TimeGrid.tsx` — Reusable 15-min drag-to-paint grid (supports horizontal scroll for multi-lane growth + vertical scroll, Master mode, Preview override mode, Guest mode, Proposal overlays, Google Calendar event overlay, Confirmed booking blocks)
  - `src/components/HostDashboard.tsx` — Main host shell (Master Calendar tab, Links tab, Overview/Activity tab)
  - `src/components/LinkBuilderModal.tsx` — Create/Edit Link + Live Interactive Guest Preview Editor (hour cropping + per-slot overrides)
  - `src/components/ConfirmBookingModal.tsx` — Confirm concrete slot from proposal + "Add to Google Calendar"
  - `src/components/GuestLinkPage.tsx` — Public `/s/:linkId` page (passcode gate if set, 1:1 & shared modes, always-on Agent summary)
  - `src/components/AgentReadableSummary.tsx` — Always-on semantic HTML + JSON exporter (both Guest & Host modes)
