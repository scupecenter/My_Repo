// Construction pack (9927): pure deadline, LTIFR and final-account rules.
export const addDays = (iso: string, days: number) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const noticeDeadline = (eventIso: string, noticeDays: number) => addDays(eventIso, noticeDays);
export const isOverdue = (deadlineIso: string | null, done: boolean, todayIso: string) => !!deadlineIso && !done && deadlineIso < todayIso;
export const ltifr = (lostTimeInjuries: number, manHours: number) => manHours > 0 ? Math.round(lostTimeInjuries * 1e6 / manHours * 1000) / 1000 : null;
export const finalAccountBalance = (v: { original: number; variations: number; claims: number; deductions: number; previouslyPaid: number }) =>
  Math.round((v.original + v.variations + v.claims - v.deductions - v.previouslyPaid) * 100) / 100;
export const recoveryPct = (delayDays: number, recoveredDays: number) => delayDays > 0 ? Math.min(100, Math.round(recoveredDays / delayDays * 1000) / 10) : 100;
