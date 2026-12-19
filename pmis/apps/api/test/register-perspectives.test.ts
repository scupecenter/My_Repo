import { describe, expect, it } from 'vitest';
import { REGISTER_PERSPECTIVE_DOMAINS, isPmoDomainDoor, perspectiveOf, pmoWriteRefused, registerPerspectives } from '../src/registers/register-perspectives.rules';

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
    expect(pmoWriteRefused('POST', '/registers/issues/records', 'pmo')).toBe(false);
    expect(pmoWriteRefused('POST', '/registers/perspectives', 'pmo')).toBe(false);
  });

  it('recognises every door of the 7 domains for strict perspective validation, reads included', () => {
    for (const path of [
      '/registers/procurement/records', '/registers/contract_boq/records/abc',
      '/registers/contractors/records', '/registers/tenders/records/abc/history',
      '/registers/tools_equipment/records', '/warehouse/movements', '/warehouse/stock',
      '/companies', '/companies/abc', '/api/v1/companies/abc/score',
    ]) expect(isPmoDomainDoor(path), path).toBe(true);
    for (const path of ['/registers/issues/records', '/registers/perspectives', '/registers', '/projects/abc'])
      expect(isPmoDomainDoor(path), path).toBe(false);
  });

  it('parses the perspective strictly', () => {
    expect(perspectiveOf(undefined)).toBeNull();
    expect(perspectiveOf('pmo')).toBe('pmo');
    expect(perspectiveOf('pmis')).toBe('pmis');
    expect(perspectiveOf('PMO')).toBe('invalid');
    expect(perspectiveOf(['pmo'])).toBe('invalid');
  });
});
