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
 */
export interface RegisterPerspective {
  /** pmo = portfolio rollup (read only); pmis = project/site records. */
  perspective: 'pmo' | 'pmis';
  scope: 'portfolio' | 'project-site';
  /** Writes always go through the existing PMIS door; PMO never writes. */
  writes: boolean;
  route: string;
}

export interface RegisterPerspectiveDomain {
  domain: string;
  name_en: string;
  name_ar: string;
  /** The one source register, or null for the bespoke warehouse store. */
  register_key: string | null;
  source: 'register' | 'bespoke';
  module_key: string;
  record_types: string[];
  perspectives: RegisterPerspective[];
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

const perspectivesOf = (route: string): RegisterPerspective[] => [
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
