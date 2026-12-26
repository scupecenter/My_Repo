import { describe, expect, it } from 'vitest';
import { classifyProposal } from '../src/ai/ai-hitl-policy';

/**
 * Item 37 (999696): independent maker-checker for sensitive AI writes and
 * the hard AI ban on PAC/FAC issuance, custody transfer and retention
 * release. Pure policy tests; the database door ai_write_sensitive mirrors
 * this classification and is covered end-to-end in ai-write.test.ts.
 */
describe('item 37 sensitive classification needs an independent checker', () => {
  it('names each sensitive axis: asset, custody, contract, financial, operational', () => {
    const cases: Array<[string, string]> = [
      ['warehouse_assets', 'sensitive_asset'],
      ['custody_register', 'sensitive_custody'],
      ['contracts', 'sensitive_contract'],
      ['invoices', 'sensitive_financial'],
      ['maintenance_tickets', 'sensitive_operational'],
    ];
    for (const [register_key, reason] of cases) {
      const v = classifyProposal('draft_records', { kind: 'record_create', register_key, body: { title: 'x' } });
      expect(v.sensitive).toBe(true);
      expect(v.makerCheckerRequired).toBe(true);
      expect(v.reasons).toContain(reason);
      expect(v.approvalRequired).toBe(true);
    }
  });

  it('sensitive fields, status moves and documents need a checker', () => {
    expect(classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { amount: 5 } })
      .makerCheckerRequired).toBe(true);
    expect(classifyProposal('status_moves', { kind: 'record_transition', register_key: 'sites', action: 'submit' })
      .makerCheckerRequired).toBe(true);
    expect(classifyProposal('documents', { kind: 'task_document', title: 't', text: 'hello' })
      .makerCheckerRequired).toBe(true);
  });

  it('a low-risk draft keeps normal single human review', () => {
    const v = classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { name: 'x' } });
    expect(v).toMatchObject({ sensitive: false, makerCheckerRequired: false, hardBanned: false, approvalRequired: true });
  });
});

describe('item 37 hard AI ban: PAC/FAC, custody transfer, retention release', () => {
  it('bans writing into sovereign registers in every write scope', () => {
    for (const register_key of ['pac', 'pac_certificates', 'fac', 'site_fac', 'custody_transfers', 'retention_releases', 'handover_batches']) {
      const v = classifyProposal('draft_records', { kind: 'record_create', register_key, body: { title: 'x' } });
      expect(v.hardBanned).toBe(true);
      expect(v.banReasons).toContain('sovereign_register');
    }
    const move = classifyProposal('status_moves', { kind: 'record_transition', register_key: 'custody', action: 'submit' });
    expect(move.hardBanned).toBe(true);
  });

  it('bans sovereign action fields even in an innocent register', () => {
    for (const body of [{ pac_issue: true }, { fac_status: 'issued' }, { custody_transfer: 'x' },
      { retention_release: true }, { contract_owner: 'om' }, { operational_custody: 'om' }]) {
      const v = classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body });
      expect(v.hardBanned).toBe(true);
    }
  });

  it('mentioning PAC/FAC in a comment is not issuance: checked, not banned', () => {
    const v = classifyProposal('comments', { kind: 'comment_record', register_key: 'pac_certificates', text: 'PAC is scheduled' });
    expect(v.hardBanned).toBe(false);
  });

  it('segment-bounded: pacific_sites and factory_notes never match pac/fac', () => {
    for (const register_key of ['pacific_sites', 'factory_notes']) {
      const v = classifyProposal('draft_records', { kind: 'record_create', register_key, body: { name: 'x' } });
      expect(v.hardBanned).toBe(false);
    }
  });

  it('ban reasons never echo field values', () => {
    const v = classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { retention_amount: 99999 } });
    expect(JSON.stringify(v)).not.toContain('99999');
  });
});

describe('item 37 hardening (999697): nested fields and the target register', () => {
  it('a sovereign or sensitive field cannot hide one level down', () => {
    expect(classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { values: { retention_release: true } } })
      .hardBanned).toBe(true);
    expect(classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { lines: [{ pac_issue: true }] } })
      .hardBanned).toBe(true);
    expect(classifyProposal('draft_records', { kind: 'record_create', register_key: 'sites', body: { data: { amount: 5 } } })
      .makerCheckerRequired).toBe(true);
  });

  it('the target register is classified like a payload register_key', () => {
    expect(classifyProposal('status_moves', { kind: 'record_transition', action: 'submit' }, { register_key: 'custody_transfers' })
      .hardBanned).toBe(true);
    expect(classifyProposal('draft_records', { kind: 'record_create', body: { name: 'x' } }, { register_key: 'invoices' })
      .makerCheckerRequired).toBe(true);
  });
});
