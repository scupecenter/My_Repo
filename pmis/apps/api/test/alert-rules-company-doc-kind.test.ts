import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The company document expiry alert kind (migration 1511): database, API kind list, contract and web mock all name it. Pure checks. */
const api = join(__dirname, '..');
const sql = readFileSync(join(api, 'prisma', 'migrations', '1511_company_doc_expiry_kind', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(api, '..', '..', 'db', 'sql', '1511_company_doc_expiry_kind.sql'), 'utf8');
const service = readFileSync(join(api, 'src', 'settings', 'alert-rules.service.ts'), 'utf8');
const openapi = readFileSync(join(api, '..', '..', 'contracts', 'openapi.yaml'), 'utf8');
const mock = readFileSync(join(api, '..', 'web', 'src', 'mocks', 'handlers.settings.ts'), 'utf8');

describe('company_doc_expiry alert kind', () => {
  it('the mirror is identical to the migration', () => expect(mirror).toBe(sql));
  it('the migration widens the check and both evaluators', () => {
    expect((sql.match(/company_doc_expiry/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });
  it('the API lists the kind with no params', () => {
    expect(service).toContain("{ kind: 'company_doc_expiry', params: [] }");
  });
  it('the contract and the web mock accept the kind', () => {
    expect(openapi).toContain('company_doc_expiry');
    expect(mock).toContain("'company_doc_expiry'");
  });
});
