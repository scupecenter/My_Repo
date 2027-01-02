import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activationProof, activationProofValid, connectorPackage, connectorReportRows, mapInboundRow } from '../src/integrations/framework/connector-package';
import { CONNECTOR_TEMPLATES } from '../src/integrations/framework/connector-templates';
const key = Buffer.alloc(32, 9);
describe('connector packages 6 (Custom) and 9 (Webhooks)', () => {
  it('catalogue OFF by default, ar/en, sealed secret only, tab 2', () => {
    for (const k of ['custom', 'webhooks']) {
      const p = connectorPackage(k)!;
      expect(p.defaultEnabled).toBe(false); expect(p.secretFields).toEqual(['secret']);
      expect(p.labelAr.length).toBeGreaterThan(0);
      expect(p.tab).toBe(2); expect(p.tabKey).toBe('messaging_notifications');
      expect(p.fieldMap.length).toBeGreaterThan(0);
    }
    // Only the two packages this carrier owns are in the contract.
    expect(connectorPackage('teams')).toBeNull();
  });
  it('destination proof binds id/kind/target/events and expires', () => {
    const cfg = { id: 'd1', kind: 'webhook', target: 'https://example.test/hook', events: ['task_assigned'] };
    const proof = activationProof(key, 'webhook', cfg, 'sealed-secret-enc', Date.now() + 60_000);
    expect(activationProofValid(key, proof, 'webhook', cfg, 'sealed-secret-enc')).toBe(true);
    expect(activationProofValid(key, proof, 'webhook', { ...cfg, target: 'https://example.test/other' }, 'sealed-secret-enc')).toBe(false);
    // Rotating the secret invalidates the proof.
    expect(activationProofValid(key, proof, 'webhook', cfg, 'rotated-secret-enc')).toBe(false);
    const old = activationProof(key, 'webhook', cfg, 'enc', Date.now() - 1000);
    expect(activationProofValid(key, old, 'webhook', cfg, 'enc')).toBe(false);
  });
  it('registered in the central connector catalogue, OFF, sealed secret', () => {
    for (const k of ['custom', 'webhooks']) {
      const t = CONNECTOR_TEMPLATES.find((x) => x.key === k)!;
      expect(t).toBeDefined();
      expect(t.secret_fields).toEqual(['secret']);
      expect(t.config_defaults.enabled).toBe(false);
      expect(t.smoke_checks).toContain('test_connection');
    }
  });
  it('report rows carry no secret material', () => {
    const rows = connectorReportRows({ custom: { enabled: false, deadLetters: 2 } });
    expect(rows.map((r) => r.key)).toEqual(['custom', 'webhooks']);
    expect(JSON.stringify(rows)).not.toMatch(/secret_enc|proof/i);
  });
  it('inbound custom field map + FK resolution', () => {
    const fm = [{ source: 'data.id', target: 'external_id', required: true },
      { source: 'data.dest', target: 'destination_id', fk_entity: 'outbound_destination', required: true },
      { source: 'data.name', target: 'name', transform: 'trim' as const }];
    const ok = mapInboundRow(fm, { data: { id: 'x1', dest: 'ext-9', name: '  A ' } },
      (_e, id) => (id === 'ext-9' ? 'local-uuid' : null));
    expect(ok.error).toBeUndefined();
    expect(ok.mapped).toEqual({ external_id: 'x1', destination_id: 'local-uuid', name: 'A' });
    expect(mapInboundRow(fm, { data: { id: 'x1', dest: 'nope' } }, () => null).error).toContain('unresolved');
  });
  it('migration: settings_registry tab 2 OFF, one automation_event_outbox, inbound FK, FORCE RLS', () => {
    const sql = readFileSync(join(__dirname, '../prisma/migrations/202701021236_custom_webhooks_audit_completion/migration.sql'), 'utf8');
    expect(sql).toContain('settings_registry');
    expect(sql).toContain('"tab": 2');
    expect(sql).toContain('automation_event_outbox');
    expect(sql).toContain('outbound_delivery_enqueue');
    expect(sql).toContain('REFERENCES public.outbound_destinations(id)');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).not.toContain('process.env');
    // Dead legacy list door dropped; the paged door is the one the service calls.
    expect(sql).toContain('DROP FUNCTION IF EXISTS public.admin_outbound_deliveries(integer);');
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION public.admin_outbound_deliveries(');
    expect(sql).not.toContain("'admin_outbound_deliveries(integer)'");
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.admin_outbound_deliveries_page(p_limit integer, p_cursor text)');
    const mirror = readFileSync(join(__dirname, '../../../db/sql/202701021236_custom_webhooks_audit_completion.sql'), 'utf8');
    expect(mirror).toBe(sql);
  });
});
