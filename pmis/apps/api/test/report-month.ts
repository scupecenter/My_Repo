/** The month ("YYYY-MM") of an instant in a time zone: the month the activity report reads (its zone is the setting calc.timezone, default Africa/Tripoli). */
export const monthInZone = (at: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit' }).format(at).slice(0, 7);
