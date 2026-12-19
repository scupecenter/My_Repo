import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { Absence, Page } from '@/api/types';
import { loadPref, savePref } from '@/lib/localPref';

/** Availability on people chips (improvement list item 19). One switch per browser, on by default (Settings, Screens, Records). */
const AVAILABILITY_KEY = 'sham.availability';
export const availabilityOn = (): boolean => loadPref<boolean>(AVAILABILITY_KEY, true) !== false;
export const setAvailability = (on: boolean): void => savePref(AVAILABILITY_KEY, on);

export type AbsenceLike = { user: { employee_id?: string | null }; kind: string; from_date: string; to_date: string };

/** Local calendar date, the same kind of value the absence dates are. */
export const today = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Employee id to absence kind for the people who are away on `day`. Only the absences the caller may already read are in the list, so nobody learns more than the Absence screen shows. */
export function awayOn(list: AbsenceLike[] | undefined, day: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const a of list ?? []) if (a.user.employee_id && a.from_date <= day && day <= a.to_date) m.set(a.user.employee_id, a.kind);
  return m;
}

/** Who is away today, among the absences this person may read (the same list as the Absence screen, same cache). Quiet when the switch is off or the list cannot be read. */
export function useAway(employeeId: string | null | undefined): string | null {
  const on = !!employeeId && availabilityOn();
  const q = useQuery({ queryKey: ['absences'], enabled: on, retry: false, staleTime: 60_000, queryFn: () => api.get<Page<Absence>>('/absences').then((r) => r.items) });
  return on ? (awayOn(q.data, today()).get(employeeId!) ?? null) : null;
}

export type AbsenceAssignWarning = { kind: string; from_date: string; to_date: string; overlap_from: string; overlap_to: string; message: string };

/** TRG-PROP-5 (0.15.4120): the advisory absence warnings of a proposed assignment. Empty when the switch is off, when nothing overlaps, or when the absence may not be read. */
export function useAbsenceAssignWarnings(userId: string | null | undefined, from?: string | null, to?: string | null): AbsenceAssignWarning[] {
  const q = useQuery({
    queryKey: ['absence-assign-warn', userId, from ?? '', to ?? ''],
    enabled: !!userId,
    retry: false,
    staleTime: 30_000,
    queryFn: () => api.get<{ enabled: boolean; warnings: AbsenceAssignWarning[] }>(`/absences/assignment-warning?user_id=${userId}${from ? `&from_date=${from}` : ''}${to ? `&to_date=${to}` : ''}`),
  });
  return q.data?.enabled ? q.data.warnings : [];
}
