/** A date the API gives without a time. */
export function showDay(date: string): string {
  return new Date(date).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
}

/** A month the API gives, such as "2026-12", as "December 2026". */
export function showMonth(month: string): string {
  return new Date(month).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** A moment the API gives, as a date and a time for the person who reads it. */
export function showMoment(at: string): string {
  return new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** The day of a moment, where the time of day is of no use. */
export function showDayOf(at: string): string {
  return new Date(at).toLocaleDateString('en-GB', { dateStyle: 'medium' });
}

/** The same without the year, for a list of what happened close together. */
export function showDayAndTime(at: string): string {
  return new Date(at).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}
