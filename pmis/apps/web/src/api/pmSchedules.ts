import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** Preventive-maintenance schedules that create drafts only (contract 0.15.161). */
type S = components["schemas"];
export type PmSchedules = S["PmSchedules"];
export type PmSchedule = S["PmSchedule"];
export type PmScheduleInput = S["PmScheduleInput"];

export const usePmSchedules = () =>
  useQuery({ queryKey: ["pmSchedules"], queryFn: () => api.get<PmSchedules>("/settings/pm-schedules") });

export function useSetPmSchedules() {
  const qc = useQueryClient();
  return useMutation<PmSchedules, ApiError, { version: number; body: { schedules: PmScheduleInput[]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/pm-schedules", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["pmSchedules"] }),
  });
}

/** One draft, saved as the caller by the register's own create path; the next due date then moves on. */
export function useGeneratePmDraft() {
  const qc = useQueryClient();
  return useMutation<{ record_id: string; register_key: string; next_due: string | null }, ApiError, string>({
    mutationFn: (id) => api.post(`/pm-schedules/${id}/generate`),
    onSettled: (_d, _e, _id) => {
      void qc.invalidateQueries({ queryKey: ["pmSchedules"] });
      void qc.invalidateQueries({ queryKey: ["register-records"] });
    },
  });
}

/** The schedules that are due today and switched on. */
export const dueSchedules = (s: PmSchedules | undefined, registerKey?: string): PmSchedule[] =>
  (s?.schedules ?? []).filter((x) => x.active !== false && x.next_due <= s!.today && (!registerKey || x.register_key === registerKey));

/** The field types a schedule copies from a record. Dates and person fields are left out: a repeat should not carry the old record's dates or people. */
const REPEAT_TYPES = ["text", "number", "list", "yes_no"];

/**
 * R2-8: a new schedule prefilled from an existing record ("Repeat this record"). Same register, site and record type; the plain field values of the record
 * (not read-only, not empty); every month, first due today. The caller reviews it and saves it like any schedule, with a reason.
 */
export function repeatFromRecord(
  def: { register_key: string; name_en: string; fields: { code: string; type: string; read_only?: boolean | null }[] },
  rec: { site_id?: string | null; record_type?: string | null; data: Record<string, unknown> },
  taken: string[], today: string, name: string,
): PmScheduleInput {
  const data: Record<string, unknown> = {};
  for (const f of def.fields) {
    const v = rec.data[f.code];
    if (REPEAT_TYPES.includes(f.type) && !f.read_only && v !== undefined && v !== null && v !== "") data[f.code] = v;
  }
  return { id: scheduleId(name, taken), name_en: name.slice(0, 120), name_ar: null, register_key: def.register_key, site_id: rec.site_id ?? null, record_type: rec.record_type ?? null, data, every: 1, unit: "month", next_due: today, active: true };
}

/** A new id from the English name: lower case, a-z 0-9 and hyphen, unique in the list. */
export function scheduleId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30) || "schedule";
  let id = base.length >= 3 ? base : `${base}-pm`;
  for (let i = 2; taken.includes(id); i++) id = `${base}-${i}`.slice(0, 40);
  return id;
}
