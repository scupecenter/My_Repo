/**
 * D6 (contract 0.15.564): the missing photo evidence of a document slot, from the photo_rules of its type (min_count). Read only: it informs, nothing is blocked.
 * A photo counts when it is a current, not superseded, not withdrawn image file of the slot.
 */
export interface PhotoFileLike {
  mime_type: string | null;
  is_current: boolean;
  superseded_by: string | null;
  /** N-100 (1222): the named shot of this version; null / absent = untagged. */
  shot_type?: string | null;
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

/** N-100 (1222): the named shots of the effective photo_rules (shot_types), or an empty list. */
export function shotTypes(rules: unknown): string[] {
  if (typeof rules !== 'object' || rules === null) return [];
  const list = (rules as { shot_types?: unknown }).shot_types;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];
}

/** N-100 (1222): every named shot must be present (photo_rules.shots_required). Off when absent. */
export function shotsRequired(rules: unknown): boolean {
  return typeof rules === 'object' && rules !== null && (rules as { shots_required?: unknown }).shots_required === true;
}

const isPhoto = (f: PhotoFileLike) => f.is_current && !f.superseded_by && typeof f.mime_type === 'string' && f.mime_type.toLowerCase().startsWith('image/');

/**
 * N-100 (1222): the named shots no current photo is tagged with yet, in the order the type names them. Null when the type
 * does not ask for its shots (shots_required off or no shot list): the count minimum alone applies then.
 */
export function shotsMissing(rules: unknown, files: PhotoFileLike[]): string[] | null {
  if (!shotsRequired(rules)) return null;
  const named = shotTypes(rules);
  if (named.length === 0) return null;
  const have = new Set(files.filter((f) => isPhoto(f) && typeof f.shot_type === 'string').map((f) => f.shot_type as string));
  return named.filter((s) => !have.has(s));
}

/**
 * N-100: the photo slots of a task that stop its send (submit). A slot stops it only when the effective photo_rules of its type (the rules of the
 * version the slot was built from, else the type's own) ask for a minimum AND carry blocks_send (off by default). A slot built before the option was
 * turned on keeps the rules of its own version, so it is not stopped. A task accepted under the historical-load waiver is never stopped.
 */
export interface PhotoGap { doc_code: string; name_en: string; name_ar: string | null; candidate_label: string | null; min_count: number; missing: number; /** 1222: the named shots still missing (shots_required); absent when the count alone gates. */ missing_shots?: string[] }

export interface PhotoGapRow {
  doc_code: string; name_en: string; name_ar: string | null; candidate_label: string | null; spec: Record<string, unknown> | null; dt_photo_rules: unknown;
  historical: boolean; mime_type: string | null; is_current: boolean | null; superseded_by: string | null; slot_id: string;
  /** 1222: the named shot of this file (document_files.shot_type). */
  shot_type: string | null;
}

export function photoGapsFromRows(rows: PhotoGapRow[]): PhotoGap[] {
  const slots = new Map<string, { head: PhotoGapRow; files: PhotoFileLike[] }>();
  for (const r of rows) {
    const s = slots.get(r.slot_id) ?? { head: r, files: [] };
    if (r.is_current !== null) s.files.push({ mime_type: r.mime_type, is_current: r.is_current, superseded_by: r.superseded_by, shot_type: r.shot_type });
    slots.set(r.slot_id, s);
  }
  const out: PhotoGap[] = [];
  for (const { head, files } of slots.values()) {
    if (head.historical) continue;
    const rules = (head.spec?.photo_rules ?? head.dt_photo_rules) as unknown;
    if (!blocksSend(rules)) continue;
    // 1222: with shots_required the named shots gate (each one needs a current photo tagged with it); the count minimum,
    // when the type also sets one, still applies. Without shots_required the count alone gates, as before.
    const missingShots = shotsMissing(rules, files);
    const min = photoMinCount(rules);
    const missing = min === null ? 0 : Math.max(0, min - countPhotos(files));
    if (missingShots !== null) {
      if (missingShots.length > 0 || missing > 0) out.push({ doc_code: head.doc_code, name_en: head.name_en, name_ar: head.name_ar, candidate_label: head.candidate_label, min_count: min ?? missingShots.length, missing, missing_shots: missingShots });
    } else if (min !== null && missing > 0) {
      out.push({ doc_code: head.doc_code, name_en: head.name_en, name_ar: head.name_ar, candidate_label: head.candidate_label, min_count: min, missing });
    }
  }
  return out.sort((a, b) => a.doc_code.localeCompare(b.doc_code));
}

export function photoGapLabels(gaps: PhotoGap[]): string[] {
  return gaps.map((g) => {
    const head = `${g.doc_code}${g.candidate_label ? ` (${g.candidate_label})` : ''}`;
    const parts: string[] = [];
    if (g.missing > 0) parts.push(`${g.missing} photo${g.missing === 1 ? '' : 's'}`);
    if (g.missing_shots && g.missing_shots.length > 0) parts.push(`shot${g.missing_shots.length === 1 ? '' : 's'}: ${g.missing_shots.join(', ')}`);
    return `${head}: ${parts.join(' + ')}`;
  });
}
