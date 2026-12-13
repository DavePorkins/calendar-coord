import type { Timestamp } from 'firebase/firestore';

export type AvailabilityState = 'available' | 'maybe' | 'unavailable';
export type LinkOverrideState = AvailabilityState | 'neutral';
export type ShareLinkMode = 'private_1to1' | 'shared_group';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  timezone: string;
  defaultDayStart: string;
  defaultDayEnd: string;
  emailNotificationsEnabled: boolean;
  notificationEmail: string;
  browserNotificationsEnabled?: boolean;
  agentFeedToken?: string | null;
  updatedAt: Timestamp;
}

export interface AvailabilityDayDoc {
  date: string;
  slots: Record<string, AvailabilityState>;
  updatedAt: Timestamp;
}

export interface ConfirmedBooking {
  id: string;
  hostUid: string;
  date: string;
  startTime: string;
  endTime: string;
  slots: string[];
  title: string;
  participantName: string;
  linkId: string | null;
  responseId: string | null;
  confirmedResponseIds?: string[];
  guestMessage?: string;
  googleEventId: string | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PublicBusyDayDoc {
  date: string;
  bookedSlots: string[];
}

export interface ResponseConfirmation {
  bookingId: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  slots: string[];
  message?: string;
}

export interface AgentFeedDoc {
  token: string;
  hostUid: string;
  hostDisplayName: string;
  timezone: string;
  text: string;
  json: string;
  updatedAt: Timestamp;
}

export interface ShareLinkDoc {
  id: string;
  hostUid: string;
  hostDisplayName: string;
  title: string;
  description: string;
  mode: ShareLinkMode;
  status: 'active' | 'closed' | 'archived';
  invitedGuestName?: string;
  startDate: string;
  endDate: string;
  dayStartTime: string;
  dayEndTime: string;
  slotDurationMinutes: 15;
  passwordHash: string | null;
  notifyOnResponse: boolean;
  overrides: Record<string, LinkOverrideState>;
  curatedSlots: Record<string, AvailabilityState>;
  lastHostViewedAt: Timestamp | null;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface LinkResponseDoc {
  id: string;
  linkId: string;
  hostUid: string;
  mode: ShareLinkMode;
  participantName: string;
  color: string;
  note: string;
  slots: string[];
  confirmedBookings?: ResponseConfirmation[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface GoogleCalendarEvent {
  id: string;
  summary?: string;
  description?: string;
  status?: string;
  transparency?: string;
  start: { date?: string; dateTime?: string; timeZone?: string };
  end: { date?: string; dateTime?: string; timeZone?: string };
}

export interface ProposalOverlayItem {
  id: string;
  label: string;
  color: string;
  linkTitle: string;
  linkId: string;
  responseId: string;
  slots: string[];
}

export interface TimeGridProps {
  dates: string[];
  dayStartTime: string;
  dayEndTime: string;
  mode: 'master' | 'preview_override' | 'guest_1to1' | 'guest_shared';
  availabilitySlots: Record<string, AvailabilityState>;
  bookedSlots?: Set<string>;
  bookings?: ConfirmedBooking[];
  guestConfirmedBookings?: ResponseConfirmation[];
  bookingMode?: boolean;
  onClickEmptySlotForBooking?: (slotId: string) => void;
  googleEvents?: GoogleCalendarEvent[];
  proposalOverlays?: ProposalOverlayItem[];
  participants?: LinkResponseDoc[];
  activeParticipantId?: string | null;
  activeBrush?: LinkOverrideState;
  onPaintHostSlot?: (slotId: string, state: LinkOverrideState) => void;
  onCommitHostBatch?: (changes: Record<string, LinkOverrideState>) => void;
  onPaintGuestSlot?: (slotId: string, selected: boolean) => void;
  onToggleGuestSlot?: (slotId: string) => void;
  onClickBooking?: (booking: ConfirmedBooking) => void;
  onClickGoogleEvent?: (event: GoogleCalendarEvent) => void;
  onClickProposalOverlay?: (overlay: ProposalOverlayItem, slotId: string) => void;
  onRequireParticipant?: () => void;
}

export type ShareLinkDraft = Omit<ShareLinkDoc, 'id' | 'createdAt' | 'updatedAt' | 'lastHostViewedAt'>;
export type BookingDraft = Omit<ConfirmedBooking, 'createdAt' | 'updatedAt' | 'slots'>;

export interface LinkBuilderModalProps {
  profile: UserProfile;
  link?: ShareLinkDoc | null;
  initialPassword?: string;
  masterByDate: Record<string, AvailabilityDayDoc>;
  bookedSlots?: Set<string>;
  onSave: (draft: ShareLinkDraft, plainPassword?: string | null) => Promise<void>;
  onClose: () => void;
}

export interface ConfirmBookingModalProps {
  hostUid: string;
  booking?: ConfirmedBooking | null;
  response?: LinkResponseDoc | null;
  groupResponses?: LinkResponseDoc[];
  linkMode?: ShareLinkMode;
  linkTitle?: string;
  initialSlotId?: string;
  onSave: (booking: BookingDraft, calendar?: { description: string }) => Promise<void>;
  onDelete?: (booking: ConfirmedBooking) => Promise<void>;
  onClose: () => void;
}

export type AgentReadableSummaryProps =
  | { mode: 'guest'; link: ShareLinkDoc; bookedSlots: ReadonlySet<string>; participants?: LinkResponseDoc[]; timezone?: string }
  | { mode: 'host'; profile: UserProfile; availabilityDays: AvailabilityDayDoc[]; bookings: ConfirmedBooking[]; links: ShareLinkDoc[]; responses: LinkResponseDoc[] };
