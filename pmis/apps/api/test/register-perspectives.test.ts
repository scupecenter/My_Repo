import { describe, expect, it } from 'vitest';
import { REGISTER_PERSPECTIVE_DOMAINS, classifyAllRegisters, classifyRegister, dashboardReportScope, isPmoDomainDoor, isPmoDomainRegister, perspectiveOf, pmoWriteRefused, registerPerspectives } from '../src/registers/register-perspectives.rules';

/** PMO register unification: procurement/warehouse/contracts/companies/contractors/tenders/tools — one register, two perspectives. */
describe('register perspectives (procurement group)', () => {
  it('covers exactly the 7 domains, each once', () => {
    expect(REGISTER_PERSPECTIVE_DOMAINS.map((d) => d.domain)).toEqual([
      'procurement', 'warehouse', 'contracts', 'companies', 'contractors', 'tenders', 'tools',
    ]);
  });

  it('gives every domain both perspectives over the one source, PMO read-only', () => {
    for (const d of REGISTER_PERSPECTIVE_DOMAINS) {
      expect(d.perspectives.map((p) => p.perspective)).toEqual(['pmo', 'pmis']);
      expect(d.perspectives[0]).toMatchObject({ scope: 'portfolio', writes: false });
      expect(d.perspectives[1]).toMatchObject({ scope: 'project-site', writes: true });
      const base = d.perspectives.map((p) => p.route.split('?')[0]);
      expect(base[0]).toBe(base[1]);
    }
  });

  it('keeps companies and contractors on the single contractors register', () => {
    const companies = REGISTER_PERSPECTIVE_DOMAINS.find((d) => d.domain === 'companies');
    const contractors = REGISTER_PERSPECTIVE_DOMAINS.find((d) => d.domain === 'contractors');
    expect(companies?.register_key).toBe('contractors');
    expect(contractors?.register_key).toBe('contractors');
    expect(companies?.record_types).toEqual(['company']);
    expect(contractors?.record_types).toEqual(['team']);
  });

  it('names the existing register for each register-backed domain and the bespoke store for warehouse', () => {
    const byDomain = new Map(REGISTER_PERSPECTIVE_DOMAINS.map((d) => [d.domain, d]));
    expect(byDomain.get('procurement')?.register_key).toBe('procurement');
    expect(byDomain.get('contracts')?.register_key).toBe('contract_boq');
    expect(byDomain.get('tenders')?.register_key).toBe('tenders');
    expect(byDomain.get('tools')?.register_key).toBe('tools_equipment');
    expect(byDomain.get('warehouse')).toMatchObject({ register_key: null, source: 'bespoke', module_key: 'warehouse' });
  });

  it('shows only domains whose module the caller may already view', () => {
    expect(registerPerspectives(new Set()).length).toBe(0);
    expect(registerPerspectives(new Set(['tenders'])).map((d) => d.domain)).toEqual(['tenders']);
    expect(registerPerspectives(new Set(['contractors'])).map((d) => d.domain)).toEqual(['companies', 'contractors']);
  });

  it('refuses every PMO write on every door of the 7 domains, and only those', () => {
    const writes: [string, string][] = [
      ['POST', '/registers/procurement/records'],
      ['PATCH', '/registers/contract_boq/records/abc'],
      ['POST', '/registers/contractors/records/abc/approve'],
      ['POST', '/registers/tenders/records/abc/comments'],
      ['DELETE', '/registers/tools_equipment/records/abc/lock'],
      ['POST', '/warehouse/items'],
      ['POST', '/companies/import'],
      ['PUT', '/companies/abc/onboarding/item'],
      ['PATCH', '/companies/abc/contacts/def'],
      ['POST', '/api/v1/companies/abc/score/adjustment'],
      ['PUT', '/warehouse/pac-settings'],
      ['POST', '/api/v1/warehouse/movements'],
      ['POST', '/api/v1/registers/procurement/records/abc/submit'],
    ];
    for (const [method, path] of writes) expect(pmoWriteRefused(method, path, 'pmo'), `${method} ${path}`).toBe(true);
    // reads, PMIS writes, no perspective and other registers pass untouched
    expect(pmoWriteRefused('GET', '/registers/procurement/records', 'pmo')).toBe(false);
    expect(pmoWriteRefused('POST', '/registers/procurement/records', 'pmis')).toBe(false);
    expect(pmoWriteRefused('POST', '/registers/procurement/records', undefined)).toBe(false);
    expect(pmoWriteRefused('POST', '/registers/issues/records', 'pmo')).toBe(true); // the one Issue register is classified too
    expect(pmoWriteRefused('POST', '/registers/perspectives', 'pmo')).toBe(false);
  });

  it('recognises every door of the 7 domains for strict perspective validation, reads included', () => {
    for (const path of [
      '/registers/procurement/records', '/registers/contract_boq/records/abc',
      '/registers/contractors/records', '/registers/tenders/records/abc/history',
      '/registers/tools_equipment/records', '/warehouse/movements', '/warehouse/stock',
      '/companies', '/companies/abc', '/api/v1/companies/abc/score',
    ]) expect(isPmoDomainDoor(path), path).toBe(true);
    for (const path of ['/registers/perspectives', '/registers', '/projects/abc'])
      expect(isPmoDomainDoor(path), path).toBe(false);
  });

  it('parses the perspective strictly', () => {
    expect(perspectiveOf(undefined)).toBeNull();
    expect(perspectiveOf('pmo')).toBe('pmo');
    expect(perspectiveOf('pmis')).toBe('pmis');
    expect(perspectiveOf('PMO')).toBe('invalid');
    expect(perspectiveOf(['pmo'])).toBe('invalid');
  });

  it('classifies every register exactly once, from its one definition', () => {
    const all = classifyAllRegisters([
      { register_key: 'benefits_realization', module_key: 'benefits', site_scoped: true, rules: { owner_unit: 'PMO' } },
      { register_key: 'issues', module_key: 'issues', site_scoped: true },
      { register_key: 'contractors', module_key: 'contractors', site_scoped: false },
      { register_key: 'issues', module_key: 'issues', site_scoped: true }, // duplicate definition never duplicates
    ]);
    expect(all.map((c) => [c.register_key, c.class])).toEqual([
      ['benefits_realization', 'pmo-central'],
      ['issues', 'project-site'],
      ['contractors', 'global-master'],
    ]);
    for (const c of all) {
      expect(c.perspectives.map((x) => x.perspective)).toEqual(['pmo', 'pmis']);
      expect(c.perspectives[0].writes).toBe(false);
      expect(c.perspectives[0].route.split('?')[0]).toBe(c.perspectives[1].route.split('?')[0]);
      expect(c.class_name_en.length).toBeGreaterThan(0);
      expect(c.class_name_ar.length).toBeGreaterThan(0);
    }
    // classification is descriptive only: names come from the one definition,
    // project filtering follows site scope only, never PMO centrality alone, nothing is shared-owned
    const named = classifyRegister({ register_key: 'issues', module_key: 'issues', site_scoped: true, name_en: 'Issues', name_ar: 'المشكلات' });
    expect(named).toMatchObject({ name_en: 'Issues', name_ar: 'المشكلات', class: 'project-site', project_filtered: true });
    expect(classifyRegister({ register_key: 'contractors', module_key: 'contractors', site_scoped: false }))
      .toMatchObject({ name_en: null, name_ar: null, class: 'global-master', project_filtered: false });
    expect(classifyRegister({ register_key: 'benefits_realization', module_key: 'pmo.benefits', site_scoped: false }))
      .toMatchObject({ class: 'pmo-central', project_filtered: false });
    expect(isPmoDomainRegister('procurement')).toBe(true);
    expect(isPmoDomainRegister('issues')).toBe(false);
  });

  it('dashboard and report read the same scope, PMO read-only', () => {
    expect(dashboardReportScope('pmo')).toMatchObject({ scope: 'authorized-projects', writes: false, project_id: null });
    expect(dashboardReportScope('pmis', 'p1')).toMatchObject({ scope: 'one-project', writes: true, project_id: 'p1' });
    for (const s of [dashboardReportScope('pmo'), dashboardReportScope('pmis')]) {
      expect(s.surface).toEqual(['dashboard', 'reports']);
      expect(s.name_en.length).toBeGreaterThan(0);
      expect(s.name_ar.length).toBeGreaterThan(0);
    }
    expect(pmoWriteRefused('POST', '/reports/definitions', 'pmo')).toBe(true);
    expect(pmoWriteRefused('PUT', '/dashboard/widgets', 'pmo')).toBe(true);
    expect(pmoWriteRefused('GET', '/dashboard', 'pmo')).toBe(false);
    expect(isPmoDomainDoor('/pmo-reports/scheduled')).toBe(true);
  });
});
