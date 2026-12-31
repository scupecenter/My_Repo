/** FEAT-02 pure rules: one open intervention per discipline by default. */
export interface InterventionSettings {
  enabled: boolean; max_open_per_discipline: number;
  allow_multiple_open_per_discipline: boolean;
  disciplines: string[]; scenarios: string[];
}
export const OPEN_STATUSES = ['planned', 'open', 'on_air'] as const;
export function effectiveMaxOpen(cfg: InterventionSettings): number {
  return cfg.allow_multiple_open_per_discipline
    ? Math.max(1, cfg.max_open_per_discipline) : 1;
}
export function canOpenIntervention(
  cfg: InterventionSettings, discipline: string, scenario: string, openForDiscipline: number,
): { ok: true } | { ok: false; message: string } {
  if (!cfg.enabled) return { ok: false, message: 'site interventions are disabled in Settings' };
  if (!cfg.disciplines.includes(discipline)) return { ok: false, message: `discipline ${discipline} is not enabled in Settings` };
  if (!cfg.scenarios.includes(scenario)) return { ok: false, message: `scenario ${scenario} is not enabled in Settings` };
  const max = effectiveMaxOpen(cfg);
  if (openForDiscipline >= max) {
    return { ok: false, message: `site already has ${openForDiscipline} open intervention(s) for discipline ${discipline} (Settings maximum ${max})` };
  }
  return { ok: true };
}
export function nextSeq(existingSeqNos: number[]): number {
  return existingSeqNos.length ? Math.max(...existingSeqNos) + 1 : 1;
}
