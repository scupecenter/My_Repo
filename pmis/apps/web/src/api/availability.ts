import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { Absence, Page } from './types';
import { availabilityOn, awayOn, today } from '@/lib/availability';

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
