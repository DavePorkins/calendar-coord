const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function randomId(length: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(length)), byte => ID_ALPHABET[byte & 63]).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

const berlinDateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Berlin',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function createLinkId(title?: string, now = new Date()): string {
  const base = title?.toLowerCase().normalize('NFC')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-/, '').slice(0, 36).replace(/-$/, '') || 'termin';
  const { year, month, day, hour, minute } = Object.fromEntries(
    berlinDateTime.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${base}-${year.padStart(4, '0')}-${month}-${day}-${hour}${minute}`;
}

export function isValidLinkId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{3,79}$/.test(id);
}

export const createAgentToken = () => randomId(40);
export const createResponseId = () => crypto.randomUUID();
export const createBookingId = () => crypto.randomUUID();

export const COLOR_PALETTE = [
  '#2563EB', '#DC2626', '#16A34A', '#D97706', '#9333EA',
  '#0891B2', '#DB2777', '#EA580C', '#65A30D', '#475569',
] as const;

export const COLOR_LABELS: Record<string, string> = {
  '#2563EB': 'Blau',
  '#DC2626': 'Rot',
  '#16A34A': 'Grün',
  '#D97706': 'Gelb',
  '#9333EA': 'Lila',
  '#0891B2': 'Türkis',
  '#DB2777': 'Pink',
  '#EA580C': 'Orange',
  '#65A30D': 'Limette',
  '#475569': 'Schiefer',
};

export function pickNextUnusedColor(usedColors: Iterable<string>): string {
  const counts = new Map<string, number>();
  for (const color of usedColors) {
    const key = color.toUpperCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return COLOR_PALETTE.reduce((best, color) =>
    (counts.get(color) ?? 0) < (counts.get(best) ?? 0) ? color : best);
}

export function findColorOwner<T extends { color: string }>(color: string, participants: readonly T[]): T | undefined {
  return participants.find(participant => participant.color.toLowerCase() === color.toLowerCase());
}

export function sanitizeName(name: string): string {
  return Array.from(name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/gu, ' ').trim())
    .slice(0, 40).join('').trimEnd();
}

export function isValidParticipantName(name: string): boolean {
  return name.length > 0 && name === sanitizeName(name);
}

export function isValidHexColor(color: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(color);
}
