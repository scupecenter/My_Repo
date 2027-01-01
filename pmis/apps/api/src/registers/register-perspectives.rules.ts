/**
 * PMO register unification, procurement group: procurement, warehouse,
 * contracts, companies, contractors, tenders and tools.
 *
 * One register, two perspectives. Every domain below names exactly one
 * existing source of records (a register_key, or the one bespoke warehouse
 * store). The PMO perspective is a read-only portfolio rollup over that same
 * source; the PMIS perspective is the project/site record door that already
 * exists. No second register, table or write door is created, and no
 * permission is widened: a domain is shown only to a caller who already
 * holds `view` on its module.
 *
 * Companies and contractors deliberately share the single `contractors`
 * register (record types company/team, migration 0025): two names, one
 * register, never two copies.
 *
 * Every active register is also classified exactly once from its single
 * definition (below). Classification is descriptive only: it never creates
 * collective ownership, a second register, or a second source. Each register
 * keeps its one owner and its one existing door; the PMO perspective reads
 * the authorized portfolio from that door and never writes, and Dashboard
 * and Report summarise that same scope.
 */
interface RegisterPerspective {
  /** pmo = portfolio rollup (read only); pmis = project/site records. */
  perspective: 'pmo' | 'pmis';
  scope: 'portfolio' | 'project-site';
  /** Writes always go through the existing PMIS door; PMO never writes. */
  writes: boolean;
  route: string;
}

/** Exactly two perspectives per register: PMO first, PMIS second — never more, never fewer. */
type RegisterPerspectives = [RegisterPerspective, RegisterPerspective];

export interface RegisterPerspectiveDomain {
  domain: string;
  name_en: string;
  name_ar: string;
  /** The one source register, or null for the bespoke warehouse store. */
  register_key: string | null;
  source: 'register' | 'bespoke';
  module_key: string;
  record_types: string[];
  perspectives: RegisterPerspectives;
}

interface DomainSeed {
  domain: string;
  name_en: string;
  name_ar: string;
  register_key: string | null;
  module_key: string;
  route: string;
  record_types?: string[];
}

const SEEDS: DomainSeed[] = [
  { domain: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات', register_key: 'procurement', module_key: 'procurement', route: '/registers/procurement' },
  { domain: 'warehouse', name_en: 'Warehouse', name_ar: 'المخزن', register_key: null, module_key: 'warehouse', route: '/warehouse' },
  { domain: 'contracts', name_en: 'Contracts', name_ar: 'العقود', register_key: 'contract_boq', module_key: 'contract_boq', route: '/registers/contract_boq' },
  { domain: 'companies', name_en: 'Companies', name_ar: 'الشركات', register_key: 'contractors', module_key: 'contractors', route: '/companies', record_types: ['company'] },
  { domain: 'contractors', name_en: 'Contractors', name_ar: 'المقاولون', register_key: 'contractors', module_key: 'contractors', route: '/companies', record_types: ['team'] },
  { domain: 'tenders', name_en: 'Bids & Tenders', name_ar: 'المناقصات', register_key: 'tenders', module_key: 'tenders', route: '/registers/tenders' },
  { domain: 'tools', name_en: 'Tools & Equipment', name_ar: 'الأدوات', register_key: 'tools_equipment', module_key: 'tools_equipment', route: '/registers/tools_equipment' },
];

const perspectivesOf = (route: string): RegisterPerspectives => [
  { perspective: 'pmo', scope: 'portfolio', writes: false, route: `${route}?perspective=pmo` },
  { perspective: 'pmis', scope: 'project-site', writes: true, route: `${route}?perspective=pmis` },
];

/** The whole group, unfiltered. Callers filter by module grant, never by name. */
export const REGISTER_PERSPECTIVE_DOMAINS: RegisterPerspectiveDomain[] = SEEDS.map((s) => ({
  domain: s.domain,
  name_en: s.name_en,
  name_ar: s.name_ar,
  register_key: s.register_key,
  source: s.register_key ? 'register' : 'bespoke',
  module_key: s.module_key,
  record_types: s.record_types ?? [],
  perspectives: perspectivesOf(s.route),
}));

/** Only the domains whose module the caller may already view. */
export function registerPerspectives(grantedModules: ReadonlySet<string>): RegisterPerspectiveDomain[] {
  return REGISTER_PERSPECTIVE_DOMAINS.filter((d) => grantedModules.has(d.module_key));
}

/**
 * Server enforcement of the PMO perspective (not a screen hint): the
 * perspective is part of the request (`?perspective=pmo|pmis` on the one
 * existing door), and a PMO request may only read. Any write method on a
 * classified register door (or a dashboard/report door) with
 * `perspective=pmo` is refused before the
 * handler runs, whatever grants the caller holds; writes stay on the PMIS
 * perspective of the same door. A perspective read of a site-scoped record is
 * additionally narrowed to the projects the caller is a member of
 * (project_members), so one project's records never leak into another
 * project's PMO rollup, list, count, search or direct-id read. Global
 * master records (companies, contractors, contracts, tenders, warehouse
 * items) belong to no project: they stay visible by module grant alone,
 * exactly as before, and are still read-only from PMO.
 */
export type Perspective = 'pmo' | 'pmis';

/** The register keys of the group (warehouse is the one bespoke store). */
const PMO_DOMAIN_REGISTER_KEYS: ReadonlySet<string> = new Set(
  REGISTER_PERSPECTIVE_DOMAINS.map((d) => d.register_key).filter((k): k is string => k !== null),
);

export function isPmoDomainRegister(key: string): boolean {
  return PMO_DOMAIN_REGISTER_KEYS.has(key);
}

/** Parses the perspective query value: absent, a known perspective, or invalid. */
export function perspectiveOf(value: unknown): Perspective | null | 'invalid' {
  if (value === undefined || value === null || value === '') return null;
  if (value === 'pmo' || value === 'pmis') return value;
  return 'invalid';
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * True when the path is a classified door, whatever the method: every path
 * under /warehouse or /companies, /registers/{key} for every classified
 * register (records, transitions, comments, locks, columns, versions — all
 * of them), and the dashboard/report doors that summarise the same scope.
 * The API prefix, if present, is ignored. An unknown perspective value on
 * such a door is refused on reads too, never a silent pass, and a write
 * carrying `perspective=pmo` on such a door is refused (pmoWriteRefused).
 * Classification grants no collective ownership: it only names the one
 * existing door and its two perspectives.
 */
export function isPmoDomainDoor(path: string): boolean {
  const segments = ((path ?? '').split('?')[0] ?? '').split('/').filter(Boolean);
  const at = segments.findIndex((s) =>
    s === 'registers' || s === 'warehouse' || s === 'companies' || s === 'dashboard' || s === 'reports' || s === 'pmo-reports');
  if (at < 0) return false;
  if (segments[at] !== 'registers') return true;
  const key = segments[at + 1];
  // Every register is classified (below), so every register door carries the two
  // perspectives over its one source; only the perspectives index itself is not a register.
  return key !== undefined && key !== 'perspectives';
}

/** One classification per register, derived from its single definition — never a copy. */
type RegisterClass = 'pmo-central' | 'project-site' | 'global-master';
export interface RegisterDefinitionLike {
  register_key: string;
  module_key: string;
  site_scoped: boolean;
  name_en?: string | null;
  name_ar?: string | null;
  rules?: { owner_unit?: string } | null;
  owner_unit?: string | null;
  register_class?: RegisterClass | null;
}

/** Bilingual class labels, so the classification is never an untranslated code. */
const REGISTER_CLASS_NAMES: Record<RegisterClass, { name_en: string; name_ar: string }> = {
  'pmo-central': { name_en: 'PMO central register', name_ar: 'سجل مركزي لدى PMO' },
  'project-site': { name_en: 'Project/site register', name_ar: 'سجل مشروع/موقع' },
  'global-master': { name_en: 'Global master register', name_ar: 'سجل رئيسي عام' },
};

export interface RegisterClassification {
  register_key: string;
  module_key: string;
  /** The register's own names from its single definition (never a copy). */
  name_en: string | null;
  name_ar: string | null;
  class: RegisterClass;
  class_name_en: string;
  class_name_ar: string;
  /** PMO reads the authorized portfolio; PMIS writes inside its project/site. Same door, same source. */
  perspectives: RegisterPerspectives;
  project_filtered: boolean;
  /** True for the procurement-group registers (the PMO domain group). */
  pmo_domain: boolean;
}

export function classifyRegister(def: RegisterDefinitionLike): RegisterClassification {
  const owner = def.owner_unit ?? def.rules?.owner_unit;
  const cls: RegisterClass = def.register_class ??
    (owner === 'PMO' || def.module_key === 'pmo' || def.module_key.startsWith('pmo.')
      ? 'pmo-central'
      : def.site_scoped
        ? 'project-site'
        : 'global-master');
  return {
    register_key: def.register_key,
    module_key: def.module_key,
    name_en: def.name_en ?? null,
    name_ar: def.name_ar ?? null,
    class: cls,
    class_name_en: REGISTER_CLASS_NAMES[cls].name_en,
    class_name_ar: REGISTER_CLASS_NAMES[cls].name_ar,
    perspectives: perspectivesOf(`/registers/${def.register_key}`),
    project_filtered: def.site_scoped,
    pmo_domain: isPmoDomainRegister(def.register_key),
  };
}

/** Classify every definition exactly once (first definition wins; duplicates never duplicate). */
export function classifyAllRegisters(defs: readonly RegisterDefinitionLike[]): RegisterClassification[] {
  const seen = new Set<string>();
  const out: RegisterClassification[] = [];
  for (const d of defs) {
    if (seen.has(d.register_key)) continue;
    seen.add(d.register_key);
    out.push(classifyRegister(d));
  }
  return out;
}

/**
 * Dashboard and Report read the SAME scope as the registers they summarise:
 * PMO perspective = authorized projects only (membership), PMIS = the one
 * project; neither surface hand-writes numbers or widens the filter, and a
 * PMO-perspective write on either door is refused by the guard above.
 */
export function dashboardReportScope(perspective: Perspective, projectId?: string | null) {
  return perspective === 'pmo'
    ? { surface: ['dashboard', 'reports'] as const, perspective, scope: 'authorized-projects' as const, name_en: 'Authorized projects', name_ar: 'المشاريع المأذونة', writes: false, project_id: null }
    : { surface: ['dashboard', 'reports'] as const, perspective, scope: 'one-project' as const, name_en: 'One project', name_ar: 'مشروع واحد', writes: true, project_id: projectId ?? null };
}

export function pmoWriteRefused(method: string, path: string, perspective: unknown): boolean {
  if (perspectiveOf(perspective) !== 'pmo') return false;
  if (READ_METHODS.has((method ?? '').toUpperCase())) return false;
  return isPmoDomainDoor(path);
}
