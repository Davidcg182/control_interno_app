// Calendar dates travel as 'YYYY-MM-DD'. Arithmetic runs in UTC so the process time zone never
// shifts a day; the caller decides which zone "today" belongs to.
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 24 * 60 * 60_000;

const toUtc = (date: string) => new Date(`${date}T00:00:00Z`);

export const isCalendarDate = (text: string): boolean =>
  isoDate.test(text) && toUtc(text).toISOString().startsWith(text);

export const addDays = (date: string, days: number): string =>
  new Date(toUtc(date).getTime() + days * dayMs).toISOString().slice(0, 10);

// Same-format dates compare as text.
export const compareDates = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
