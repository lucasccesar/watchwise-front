export const pickTemplateLimits = {
  name: 120,
  description: 5000,
  cover: 2048,
  categories: 50,
  optionsPerCategory: 100,
  totalOptions: 200,
  distinctTargets: 100,
};

function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function hasValidPickDateRange(start: string, end: string): boolean {
  return (!start && !end) || (isCalendarDay(start) && isCalendarDay(end) && start <= end);
}

export function isPickCoverUrl(value: string): boolean {
  if (value.length > pickTemplateLimits.cover) return false;
  try {
    const url = new URL(value);
    return /^https?:\/\//i.test(value) && (url.protocol === 'http:' || url.protocol === 'https:');
  } catch {
    return false;
  }
}
