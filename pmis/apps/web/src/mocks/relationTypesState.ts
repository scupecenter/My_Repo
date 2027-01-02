/** The relation types catalogue of the mock server (migration 4207), shared by the Settings handlers and the record relation handlers. */
export interface MockRelType { key: string; label_en: string; label_ar: string; inverse_label_en: string; inverse_label_ar: string; blocking: boolean; active: boolean }

const SEED: MockRelType[] = [
  { key: 'blocks', label_en: 'Blocks', label_ar: 'يعطّل', inverse_label_en: 'Blocked by', inverse_label_ar: 'معطَّل بواسطة', blocking: true, active: true },
  { key: 'duplicates', label_en: 'Duplicates', label_ar: 'مكرر لـ', inverse_label_en: 'Duplicated by', inverse_label_ar: 'مكرَّر بواسطة', blocking: false, active: true },
  { key: 'relates', label_en: 'Relates to', label_ar: 'مرتبط بـ', inverse_label_en: 'Related from', inverse_label_ar: 'مرتبط من', blocking: false, active: true },
];

export let relTypesState: { version: number; types: MockRelType[] } = { version: 0, types: SEED.map((x) => ({ ...x })) };
export const setRelTypesState = (s: { version: number; types: MockRelType[] }) => { relTypesState = s; };
export const resetRelTypesState = () => { relTypesState = { version: 0, types: SEED.map((x) => ({ ...x })) }; };
