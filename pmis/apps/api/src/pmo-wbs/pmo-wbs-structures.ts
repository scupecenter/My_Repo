// WBS structures (migration 9921): pure coding, RACI and settings rules shared by the API and the web.
export interface CodingSettings { separator: string; pad: number; auto_code: boolean; max_depth: number }
export const DEFAULT_CODING: CodingSettings = { separator: '.', pad: 2, auto_code: false, max_depth: 6 };

export function nextWbsCode(parentCode: string | null, childCount: number, coding: CodingSettings = DEFAULT_CODING): string {
  const seg = String(childCount + 1).padStart(Math.max(1, Math.min(4, coding.pad)), '0');
  return parentCode ? `${parentCode}${coding.separator}${seg}` : seg;
}

export function wbsDepth(code: string, coding: CodingSettings = DEFAULT_CODING): number {
  return code.split(coding.separator).filter(Boolean).length;
}

export type RaciRole = 'R' | 'A' | 'C' | 'I';
export interface RaciEntry { user_id: string; role: RaciRole }

/** Exactly one Accountable, at least one Responsible, no duplicate user+role. */
export function raciErrors(entries: RaciEntry[]): string[] {
  const errs: string[] = [];
  if (entries.filter((e) => e.role === 'A').length !== 1) errs.push('exactly_one_accountable');
  if (entries.filter((e) => e.role === 'R').length < 1) errs.push('responsible_required');
  const seen = new Set<string>();
  for (const e of entries) {
    const k = `${e.user_id}:${e.role}`;
    if (seen.has(k)) errs.push('duplicate_entry');
    seen.add(k);
  }
  return errs;
}

/** The one editable definition of the sequence: workflow steps, phases, gates, milestones and tasks. */
export interface WorkflowEntry { code: string; name_en: string; name_ar?: string; order: number }
export const WORKFLOW_LISTS = ['sequence', 'phases', 'gates', 'milestones', 'tasks'] as const;
export type WorkflowList = (typeof WORKFLOW_LISTS)[number];
export const STRUCTURE_KINDS = ['obs', 'cbs', 'rbs', 'wps'] as const;
export type StructureKind = (typeof STRUCTURE_KINDS)[number];

export interface WbsStructuresSettings {
  enabled: boolean;
  coding: CodingSettings;
  workflow: Record<WorkflowList, WorkflowEntry[]>;
  require_dictionary: boolean;
  require_owner: boolean;
  require_raci_accountable: boolean;
  require_control_account: boolean;
  notify: { owner: boolean; raci: boolean; cam: boolean };
  structure_kinds: StructureKind[];
}

export const DEFAULT_WBS_STRUCTURES_SETTINGS: WbsStructuresSettings = {
  enabled: false,
  coding: { ...DEFAULT_CODING },
  workflow: { sequence: [], phases: [], gates: [], milestones: [], tasks: [] },
  require_dictionary: false,
  require_owner: false,
  require_raci_accountable: false,
  require_control_account: false,
  notify: { owner: false, raci: false, cam: false },
  structure_kinds: [...STRUCTURE_KINDS],
};

const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Mirror of pmo_wbs_structures_settings_valid (9921): the same refusal before the database is asked. */
export function wbsStructuresSettingsErrors(p: unknown): string[] {
  if (!isObj(p)) return ['settings_object'];
  const errs: string[] = [];
  const coding = isObj(p.coding) ? p.coding : {};
  if (!isBool(p.enabled)) errs.push('enabled');
  if (typeof coding.separator !== 'string' || !/^[^A-Za-z0-9]{1,3}$/.test(coding.separator)) errs.push('coding.separator');
  if (!Number.isInteger(coding.pad) || (coding.pad as number) < 1 || (coding.pad as number) > 4) errs.push('coding.pad');
  if (!isBool(coding.auto_code)) errs.push('coding.auto_code');
  if (!Number.isInteger(coding.max_depth) || (coding.max_depth as number) < 1 || (coding.max_depth as number) > 12) errs.push('coding.max_depth');
  for (const k of ['require_dictionary', 'require_owner', 'require_raci_accountable', 'require_control_account'] as const) {
    if (!isBool(p[k])) errs.push(k);
  }
  const notify = isObj(p.notify) ? p.notify : {};
  for (const k of ['owner', 'raci', 'cam'] as const) if (!isBool(notify[k])) errs.push(`notify.${k}`);
  const kinds = Array.isArray(p.structure_kinds) ? p.structure_kinds : [];
  if (kinds.length < 1 || kinds.length > 4 || new Set(kinds).size !== kinds.length
    || kinds.some((k) => !(STRUCTURE_KINDS as readonly unknown[]).includes(k))) errs.push('structure_kinds');
  const workflow = isObj(p.workflow) ? p.workflow : {};
  for (const lst of WORKFLOW_LISTS) {
    const entries = workflow[lst];
    if (!Array.isArray(entries) || entries.length > 200) { errs.push(`workflow.${lst}`); continue; }
    const codes = new Set<string>();
    for (const e of entries) {
      if (!isObj(e) || typeof e.code !== 'string' || !CODE.test(e.code)
        || typeof e.name_en !== 'string' || e.name_en.trim().length < 1 || e.name_en.trim().length > 120
        || (e.name_ar !== undefined && e.name_ar !== null && (typeof e.name_ar !== 'string' || e.name_ar.length > 120))
        || !Number.isInteger(e.order) || (e.order as number) < 0 || (e.order as number) > 9999) {
        errs.push(`workflow.${lst}.entry`);
      } else if (codes.has(e.code)) errs.push(`workflow.${lst}.duplicate_code`);
      else codes.add(e.code);
    }
  }
  return errs;
}
