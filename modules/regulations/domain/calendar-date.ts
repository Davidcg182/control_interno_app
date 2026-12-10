// Same rule as platform's calendar dates, rewritten here: a module never imports another.
// An impossible month or day is an invalid Date, which toISOString would throw on.
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

export function isCalendarDate(text: string): boolean {
  if (!isoDate.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}
