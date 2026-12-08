/**
 * D6 (contract 0.15.564): the missing photo evidence of a document slot, from the photo_rules of its type (min_count). Read only: it informs, nothing is blocked.
 * A photo counts when it is a current, not superseded, not withdrawn image file of the slot.
 */
export interface PhotoFileLike {
  mime_type: string | null;
  is_current: boolean;
  superseded_by: string | null;
}

/** min_count of the effective photo_rules, or null when the type asks for no minimum. */
export function photoMinCount(rules: unknown): number | null {
  if (typeof rules !== 'object' || rules === null) return null;
  const n = (rules as { min_count?: unknown }).min_count;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null;
}

export function countPhotos(files: PhotoFileLike[]): number {
  return files.filter((f) => f.is_current && !f.superseded_by && typeof f.mime_type === 'string' && f.mime_type.toLowerCase().startsWith('image/')).length;
}

/** How many photos are still missing (0 when the minimum is met), null when the slot has no photo minimum. */
export function photosMissing(rules: unknown, files: PhotoFileLike[]): number | null {
  const min = photoMinCount(rules);
  return min === null ? null : Math.max(0, min - countPhotos(files));
}

/** N-100: the type asks for its photo minimum to be met before the task is sent (photo_rules.blocks_send). Off when absent. */
export function blocksSend(rules: unknown): boolean {
  return typeof rules === 'object' && rules !== null && (rules as { blocks_send?: unknown }).blocks_send === true;
}

/**
 * N-100: the photo slots of a task that stop its send (submit). A slot stops it only when the effective photo_rules of its type (the rules of the
 * version the slot was built from, else the type's own) ask for a minimum AND carry blocks_send (off by default). A slot built before the option was
 * turned on keeps the rules of its own version, so it is not stopped. A task accepted under the historical-load waiver is never stopped.
 */
export interface PhotoGap { doc_code: string; name_en: string; name_ar: string | null; candidate_label: string | null; min_count: number; missing: number }

export interface PhotoGapRow {
  doc_code: string; name_en: string; name_ar: string | null; candidate_label: string | null; spec: Record<string, unknown> | null; dt_photo_rules: unknown;
  historical: boolean; mime_type: string | null; is_current: boolean | null; superseded_by: string | null; slot_id: string;
}

export function photoGapsFromRows(rows: PhotoGapRow[]): PhotoGap[] {
  const slots = new Map<string, { head: PhotoGapRow; files: PhotoFileLike[] }>();
  for (const r of rows) {
    const s = slots.get(r.slot_id) ?? { head: r, files: [] };
    if (r.is_current !== null) s.files.push({ mime_type: r.mime_type, is_current: r.is_current, superseded_by: r.superseded_by });
    slots.set(r.slot_id, s);
  }
  const out: PhotoGap[] = [];
  for (const { head, files } of slots.values()) {
    if (head.historical) continue;
    const rules = (head.spec?.photo_rules ?? head.dt_photo_rules) as unknown;
    const min = photoMinCount(rules);
    if (min === null || !blocksSend(rules)) continue;
    const missing = Math.max(0, min - countPhotos(files));
    if (missing > 0) out.push({ doc_code: head.doc_code, name_en: head.name_en, name_ar: head.name_ar, candidate_label: head.candidate_label, min_count: min, missing });
  }
  return out.sort((a, b) => a.doc_code.localeCompare(b.doc_code));
}

export function photoGapLabels(gaps: PhotoGap[]): string[] {
  return gaps.map((g) => `${g.doc_code}${g.candidate_label ? ` (${g.candidate_label})` : ''}: ${g.missing} photo${g.missing === 1 ? '' : 's'}`);
}
