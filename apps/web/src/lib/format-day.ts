// A calendar day: formatted in UTC, where it was parsed, so it never shifts a day.
const dayFormat = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone: 'UTC' });

export const formatDay = (day: string) => dayFormat.format(new Date(day));
