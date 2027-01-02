/** 0.15.1631 (N-108, block part): the sign-in block, in memory, off by default. */
export const sblock: { enabled: boolean; text_en: string; text_ar: string; version: number; updated_at: string | null; updated_by: { id: string; display_name: string; employee_id: string | null } | null } =
  { enabled: false, text_en: '', text_ar: '', version: 1, updated_at: null, updated_by: null };
