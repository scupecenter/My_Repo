import { getOrgZone } from './orgZone';

/** Today's date (YYYY-MM-DD) in the organisation time zone (calc.timezone, Africa/Tripoli by default), the zone every effective date is checked in. */
export const tripoliToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: getOrgZone(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
