/** A moment the API gives, as a date and a time for the person who reads it. */
export function showMoment(at: string): string {
  return new Date(at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
}

/** The day of a moment, where the time of day is of no use. */
export function showDay(at: string): string {
  return new Date(at).toLocaleDateString('en-GB', { dateStyle: 'medium' });
}
