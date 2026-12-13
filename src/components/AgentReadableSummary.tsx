import { buildRangesFromSlots, expandRangeToSlots, generateDateRange, makeSlotId, parseSlotId } from '../lib/time';
import type { AgentReadableSummaryProps, AvailabilityState, LinkResponseDoc, ShareLinkDoc } from '../lib/types';

const states = ['available', 'maybe', 'unavailable', 'booked'] as const;
type State = typeof states[number];
const labels: Record<State, string> = {
  available: 'Frei', maybe: 'Puffer', unavailable: 'Gesperrt', booked: 'Belegt',
};

function rangesByState(slots: Iterable<[string, State]>, dates: string[]) {
  const groups: Record<State, string[]> = { available: [], maybe: [], unavailable: [], booked: [] };
  for (const [slot, state] of slots) groups[state].push(slot);
  const ranges = Object.fromEntries(states.map(state => [state, buildRangesFromSlots(groups[state], dates)]));
  return dates.map(date => ({
    date,
    available: ranges.available[date],
    maybe: ranges.maybe[date],
    unavailable: ranges.unavailable[date],
    booked: ranges.booked[date],
  }));
}

function linkDetails(link: ShareLinkDoc) {
  const { title, description, mode, startDate, endDate, dayStartTime, dayEndTime } = link;
  return { title, description, mode, startDate, endDate, dayStartTime, dayEndTime };
}

function participantRanges(participants: LinkResponseDoc[], dates: string[], allowed?: ReadonlySet<string>) {
  return participants.map(({ participantName, note, slots }) => ({
    participantName,
    note,
    days: Object.entries(buildRangesFromSlots(allowed ? slots.filter(slot => allowed.has(slot)) : slots, dates))
      .filter(([, ranges]) => ranges.length > 0)
      .map(([date, ranges]) => ({ date, ranges })),
  }));
}

type Day = Omit<ReturnType<typeof rangesByState>[number], 'booked'> & { booked?: string[] };
type Participant = ReturnType<typeof participantRanges>[number];
type SummaryProps = AgentReadableSummaryProps & { ownResponseId?: string | null };

function describeDay(day: Day) {
  return states.filter(state => day[state]?.length).map(state => labels[state] + ' ' + day[state]?.join(', '))
    .join(' · ') || 'Keine markierten Zeiten';
}

function describeParticipant(participant: Participant) {
  const times = participant.days.map(day => day.date + ' ' + day.ranges.join(', ')).join(' · ');
  return [participant.participantName, participant.note, times || 'Keine Vorschläge'].filter(Boolean).join(' · ');
}

export function buildHostCoordinationPayload({
  profile, availabilityDays, bookings, links, responses,
}: Omit<Extract<AgentReadableSummaryProps, { mode: 'host' }>, 'mode'>): { json: string; text: string } {
  const dates = [...new Set(availabilityDays.map(day => day.date))].sort();
  const slots = availabilityDays.flatMap(day => Object.entries(day.slots).map(
    ([time, state]): [string, AvailabilityState] => [makeSlotId(day.date, time), state],
  ));
  const masterCalendar = rangesByState(slots, dates);
  const confirmedBookings = bookings.map(({ date, startTime, endTime, title, participantName, linkId, responseId }) =>
    ({ date, startTime, endTime, title, participantName, linkId, responseId }));
  const activeLinks = links.filter(link => link.status === 'active').map(link => {
    const linkResponses = responses.filter(response => response.linkId === link.id);
    const proposedDates = [...new Set(linkResponses.flatMap(response => response.slots.flatMap(slot => {
      const parsed = parseSlotId(slot);
      return parsed ? [parsed.date] : [];
    })))].sort();
    return {
      id: link.id,
      ...linkDetails(link),
      participants: participantRanges(linkResponses, proposedDates),
    };
  });
  const instructions = 'Plane ohne Überschneidungen mit bestätigten Terminen. Bevorzuge freie Zeiten und weise auf Pufferzeiten hin. Prüfe für jeden Vorschlag die Zeiten der Beteiligten.';
  const data = {
    host: profile.displayName,
    timezone: profile.timezone || 'Europe/Berlin',
    slotDurationMinutes: 15,
    instructions, masterCalendar, confirmedBookings, activeLinks,
  };
  const text = [
    '# Calendar-Coord · Terminabstimmung für ' + data.host,
    data.timezone + ' · 15-Minuten-Raster',
    instructions,
    '',
    '## Master-Kalender',
    ...(masterCalendar.length ? masterCalendar.map(day => '- ' + day.date + ' · ' + describeDay(day)) : ['Keine Zeiten eingetragen.']),
    '',
    '## Bestätigte Termine',
    ...(confirmedBookings.length ? confirmedBookings.map(booking =>
      '- ' + [booking.date + ' ' + booking.startTime + '–' + booking.endTime, booking.title, booking.participantName].filter(Boolean).join(' · '),
    ) : ['Keine bestätigten Termine.']),
    '',
    '## Aktive Terminlinks',
    ...(activeLinks.length ? activeLinks.flatMap(link => [
      '### ' + link.title,
      link.description,
      link.startDate + ' bis ' + link.endDate + ' · ' + link.dayStartTime + '–' + link.dayEndTime + ' · ' + link.mode,
      ...(link.participants.length ? link.participants.map(participant => '- ' + describeParticipant(participant)) : ['Keine Antworten.']),
      '',
    ]) : ['Keine aktiven Links.']),
  ].join('\n');
  return { json: JSON.stringify(data, null, 2), text };
}

function JsonScript({ id, json }: { id: string; json: string }) {
  return <script id={id} type="application/json" dangerouslySetInnerHTML={{ __html: json.replace(/</g, '\\u003c') }} />;
}

export function AgentReadableSummary(props: SummaryProps) {
  if (props.mode === 'host') {
    const { json, text } = buildHostCoordinationPayload(props);
    return <>
      <section className="sr-only" aria-label="Strukturierte Terminabstimmung">
        <h2>Calendar-Coord · Terminabstimmung</h2>
        <pre>{text}</pre>
      </section>
      <JsonScript id="calendercoord-host-coordination-json" json={json} />
    </>;
  }

  const { link, bookedSlots } = props;
  const dates = generateDateRange(link.startDate, link.endDate);
  const visibleSlots = new Set(dates.flatMap(date => expandRangeToSlots(date, link.dayStartTime, link.dayEndTime)));
  const eligible = (props.participants ?? []).filter(response => response.linkId === link.id && response.mode === link.mode);
  // In private mode the caller supplies the visitor's own response only. Fail closed on ambiguous input.
  const visibleParticipants = link.mode === 'private_1to1' && eligible.length !== 1 ? [] : eligible;
  const ownResponse = link.mode === 'private_1to1'
    ? visibleParticipants[0]
    : visibleParticipants.find(response => response.id === props.ownResponseId);
  const confirmedBookings = ownResponse?.confirmedBookings ?? [];
  const confirmedSlots = new Set(confirmedBookings.flatMap(booking => booking.slots));
  const effectiveSlots: [string, State][] = [];
  for (const slot of visibleSlots) {
    if (confirmedSlots.has(slot)) continue;
    if (bookedSlots.has(slot)) effectiveSlots.push([slot, 'unavailable']);
    else if (link.curatedSlots[slot]) effectiveSlots.push([slot, link.curatedSlots[slot]]);
  }
  const participants = participantRanges(visibleParticipants, dates, visibleSlots);
  const data = {
    ...linkDetails(link),
    timezone: props.timezone ?? 'Europe/Berlin',
    slotDurationMinutes: 15,
    status: link.status,
    days: rangesByState(effectiveSlots, dates).map(({ date, available, maybe, unavailable }) =>
      ({ date, available, maybe, unavailable })),
    confirmedBookings,
    participants,
  };
  return <>
    <section className="sr-only" aria-label="Strukturierte Terminübersicht">
      <h2>{data.title}</h2>
      {data.description && <p>{data.description}</p>}
      <p>{data.startDate} bis {data.endDate} · {data.dayStartTime}–{data.dayEndTime} · {data.timezone} · 15-Minuten-Raster · {link.mode === 'private_1to1' ? 'Privater 1:1-Termin' : 'Gruppentermin'}</p>
      <ul>{data.days.map(day => <li key={day.date}>{day.date} · {describeDay(day)}</li>)}</ul>
      {confirmedBookings.length > 0 && <>
        <h3>Bestätigte Termine</h3>
        <ul>{confirmedBookings.map(booking => <li key={booking.bookingId}>
          {booking.title} · {booking.date} · {booking.startTime}–{booking.endTime} Uhr
        </li>)}</ul>
      </>}
      {participants.length > 0 && <>
        <h3>Vorgeschlagene Zeiten</h3>
        <ul>{participants.map((participant, index) => <li key={index}>{describeParticipant(participant)}</li>)}</ul>
      </>}
    </section>
    <JsonScript id="calendercoord-schedule-json" json={JSON.stringify(data)} />
  </>;
}

