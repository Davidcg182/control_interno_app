// The calendar date in a time zone, as 'YYYY-MM-DD'. en-CA formats dates in that order.
export function todayIn(timeZone: string, now: () => Date = () => new Date()): () => string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return () => {
    const parts = format.formatToParts(now());
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  };
}
