import type { AvailabilityDayDoc, AvailabilityState, LinkOverrideState } from './types';

export const SLOT_MINUTES = 15;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const timePattern = /^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/;

function utcDate(date: string): Date {
  const value = new Date(date + 'T00:00:00Z');
  if (!datePattern.test(date) || !Number.isFinite(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    throw new RangeError('Ungültiges Datum: ' + date);
  }
  return value;
}

function minutes(time: string): number {
  if (time === '24:00') return 1440;
  if (!timePattern.test(time)) throw new RangeError('Ungültige Uhrzeit: ' + time);
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function clock(value: number): string {
  return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0');
}

export function makeSlotId(date: string, time: string): string {
  return date + '_' + time;
}

export function parseSlotId(slotId: string): { date: string; time: string } | null {
  const [date, time, extra] = slotId.split('_');
  if (extra !== undefined || !datePattern.test(date) || !timePattern.test(time)) return null;
  try {
    utcDate(date);
    return { date, time };
  } catch {
    return null;
  }
}

export function generateTimeBlocks(startTime: string, endTime: string): string[] {
  const end = minutes(endTime);
  const blocks: string[] = [];
  for (let time = minutes(startTime); time < end; time += SLOT_MINUTES) blocks.push(clock(time));
  return blocks;
}

export function addDays(date: string, amount: number): string {
  const value = utcDate(date);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

export function generateDateRange(startDate: string, endDate: string): string[] {
  utcDate(startDate);
  utcDate(endDate);
  const dates: string[] = [];
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    dates.push(date);
    if (date === endDate) break;
  }
  return dates;
}

export function getWeekDates(anchorDate: string): string[] {
  const weekday = utcDate(anchorDate).getUTCDay();
  const monday = addDays(anchorDate, -((weekday + 6) % 7));
  return generateDateRange(monday, addDays(monday, 6));
}

export function formatGermanDay(date: string): string {
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC',
  }).format(utcDate(date));
}

export function expandRangeToSlots(date: string, startTime: string, endTime: string): string[] {
  utcDate(date);
  return generateTimeBlocks(startTime, endTime).map(time => makeSlotId(date, time));
}

export function buildRangesFromSlots(
  slots: Iterable<string>, dates: readonly string[],
): Record<string, string[]> {
  const timesByDate = new Map(dates.map(date => [date, new Set<number>()]));
  for (const id of slots) {
    const slot = parseSlotId(id);
    if (slot) timesByDate.get(slot.date)?.add(minutes(slot.time));
  }
  const ranges: Record<string, string[]> = {};
  for (const [date, times] of timesByDate) {
    const merged: { start: number; end: number }[] = [];
    for (const time of [...times].sort((a, b) => a - b)) {
      const previous = merged.at(-1);
      if (previous?.end === time) previous.end += SLOT_MINUTES;
      else merged.push({ start: time, end: time + SLOT_MINUTES });
    }
    ranges[date] = merged.map(({ start, end }) => clock(start) + '–' + clock(end));
  }
  return ranges;
}

export function computeCuratedSlots(
  masterByDate: Readonly<Record<string, AvailabilityDayDoc>>,
  overrides: Readonly<Record<string, LinkOverrideState>>,
  dates: readonly string[],
  dayStartTime: string,
  dayEndTime: string,
): Record<string, AvailabilityState> {
  const times = generateTimeBlocks(dayStartTime, dayEndTime);
  const curated: Record<string, AvailabilityState> = {};
  for (const date of dates) {
    for (const time of times) {
      const id = makeSlotId(date, time);
      const state = overrides[id] ?? masterByDate[date]?.slots[time];
      if (state && state !== 'neutral') curated[id] = state;
    }
  }
  return curated;
}
