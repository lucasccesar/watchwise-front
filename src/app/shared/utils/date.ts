const CALENDAR_DATE_PREFIX = /^(\d{4})-(\d{2})-(\d{2})(?=$|[T ])/;
const RELEASE_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;

export function toLocalDateKey(date = new Date()): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseCalendarDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const match = CALENDAR_DATE_PREFIX.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  if (
    !Number.isFinite(date.getTime())
    || date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

export function parseTimestampSafe(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function formatReleaseTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const match = RELEASE_TIME_PATTERN.exec(value.trim());
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}
