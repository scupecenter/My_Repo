import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The company document expiry alert kind: one kind only (8035 params, 8855 repeat_weekly); 1511 adds no second kind. Pure checks. */
const api = join(__dirname, '..');
const sql = readFileSync(join(api, 'prisma', 'migrations', '1511_company_doc_expiry_kind', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(api, '..', '..', 'db', 'sql', '1511_company_doc_expiry_kind.sql'), 'utf8');
const service = readFileSync(join(api, 'src', 'settings', 'alert-rules.service.ts'), 'utf8');
const openapi = readFileSync(join(api, '..', '..', 'contracts', 'openapi.yaml'), 'utf8');
const mock = readFileSync(join(api, '..', 'web', 'src', 'mocks', 'handlers.settings.ts'), 'utf8');

describe('company_doc_expiry alert kind', () => {
  it('the mirror is identical to the migration', () => expect(mirror).toBe(sql));
  it('1511 is a documented no-op so the 8035/8855 anchors stay intact', () => {
    expect(sql).toContain('8035');
    expect(sql).toContain('8855');
    expect(sql).not.toContain('alert_rule_params_errs');
  });
  it('the API lists the kind once, with its params', () => {
    expect(service.match(/kind: 'company_doc_expiry'/g)).toHaveLength(1);
    expect(service).toContain("{ kind: 'company_doc_expiry', params: ['type_code', 'days', 'repeat_weekly'] }");
  });
  it('the contract and the web mock name the kind once in each list', () => {
    expect(openapi).not.toContain('company_doc_expiry, company_doc_expiry');
    expect(mock.match(/kind: 'company_doc_expiry'/g)).toHaveLength(1);
  });
});
