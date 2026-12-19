import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { disburseRefusal, normalizePmoLedgerSettings, PMO_LEDGER_DEFAULTS } from '../src/pmo-ledger/pmo-ledger.service';

describe('PMO central hub ledger', () => {
  it('defaults off, request required, no over-limit; settings normalize from the admin screen only', () => {
    expect(PMO_LEDGER_DEFAULTS).toEqual({ enabled: false, require_request: true, allow_over_limit: false });
    expect(normalizePmoLedgerSettings({ enabled: true })).toEqual({ enabled: true, require_request: true, allow_over_limit: false });
    expect(normalizePmoLedgerSettings('junk')).toEqual(PMO_LEDGER_DEFAULTS);
  });
  it('disbursement refuses beyond PMO stock and beyond the project ceiling; returns free the ceiling', () => {
    const base = { balance: 1000, allocatedOut: 400, returned: 100, limit: 500, allowOverLimit: false };
    expect(disburseRefusal({ ...base, amount: 200 })).toBeNull();
    expect(disburseRefusal({ ...base, amount: 201 })).toBe('exceeds_project_allocation');
    expect(disburseRefusal({ ...base, amount: 1001, allowOverLimit: true })).toBe('exceeds_pmo_stock');
    expect(disburseRefusal({ ...base, amount: 0 })).toBe('amount_must_be_positive');
  });
  it('migration keeps stock PMO-owned, allocation per project, entries append-only with request gate, reports derived', () => {
    const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12525_pmo_ledger', 'migration.sql'), 'utf8');
    for (const needle of ['pmo_ledger_accounts', 'pmo_project_allocations', 'pmo_ledger_entries',
      'pmo_ledger_balances', 'pmo_ledger_project_report', 'request_ref IS NOT NULL', 'FORCE ROW LEVEL SECURITY']) {
      expect(sql, needle).toContain(needle);
    }
    const screen = readFileSync(join(__dirname, '..', '..', 'web', 'src', 'pages', 'settings', 'PmoLedgerSettings.tsx'), 'utf8');
    expect(screen).toContain('data-testid="page-pmo-ledger"');
    expect(screen).toContain('project_report');
  });
});

describe('PMO ledger auto-close (Ahmed 08:45)', () => {
  it('handover/disbursement closes the request, reflects in the plan and notifies the engineer', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'pmo-ledger', 'pmo-ledger.service.ts'), 'utf8');
    expect(svc).toContain("state = 'closed_pmo', locked = true");
    expect(svc).toContain('pmo_request_events');
    expect(svc).toContain('open_by_project');
    expect(svc).toContain('recent_entries');
  });
});
