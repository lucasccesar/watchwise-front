import { parseCalendarDate } from './date';

const NUMBER_FORMATTER = new Intl.NumberFormat('pt-BR');
const SCORE_FORMATTER = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const SHORT_DATE_FORMATTER = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' });
const LONG_WEEKDAY_DATE_FORMATTER = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const MONTH_YEAR_FORMATTER = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });
const FULL_UTC_DATE_FORMATTER = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' });

export function formatPtBrNumber(value: number | null | undefined): string {
  return NUMBER_FORMATTER.format(value ?? 0);
}

export function formatPtBrScore(value: number): string {
  return SCORE_FORMATTER.format(value);
}

export function formatPtBrShortDate(value: string | null | undefined, fallback = ''): string {
  const date = parseCalendarDate(value);
  return date ? SHORT_DATE_FORMATTER.format(date) : fallback;
}

export function formatPtBrLongWeekdayDate(date: Date): string {
  if (!Number.isFinite(date.getTime())) return '';
  const formatted = LONG_WEEKDAY_DATE_FORMATTER.format(date);
  return formatted.charAt(0).toLocaleUpperCase('pt-BR') + formatted.slice(1);
}

export function formatPtBrMonthYear(date: Date): string {
  return Number.isFinite(date.getTime()) ? MONTH_YEAR_FORMATTER.format(date) : '';
}

export function formatPtBrFullUtcDate(dateKey: string): string {
  const date = new Date(`${dateKey}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === dateKey
    ? FULL_UTC_DATE_FORMATTER.format(date)
    : dateKey;
}
