import { describe, expect, it } from 'vitest';
import { activationProof, activationProofValid, collectPages, connectorPackage, connectorReportRows, literalHostRefused, redactConnectorPayload, retryDecision } from '../src/integrations/framework/connector-package';
import { CONNECTOR_TEMPLATES } from '../src/integrations/framework/connector-templates';
const key = Buffer.alloc(32, 9);
describe('connector packages 6 (Custom) and 9 (Webhooks)', () => {
  it('catalogue OFF by default, ar/en, sealed secret only', () => {
    for (const k of ['custom', 'webhooks']) {
      const p = connectorPackage(k)!;
      expect(p.defaultEnabled).toBe(false); expect(p.secretFields).toEqual(['secret']);
      expect(p.labelAr.length).toBeGreaterThan(0);
    }
  });
  it('destination proof binds id/kind/target/events and expires', () => {
    const cfg = { id: 'd1', kind: 'webhook', target: 'https://example.test/hook', events: ['task_assigned'] };
    const proof = activationProof(key, 'webhook', cfg, 'sealed-secret-enc', Date.now() + 60_000);
    expect(activationProofValid(key, proof, 'webhook', cfg, 'sealed-secret-enc')).toBe(true);
    expect(activationProofValid(key, proof, 'webhook', { ...cfg, target: 'https://example.test/other' }, 'sealed-secret-enc')).toBe(false);
    // Rotating the secret invalidates the proof.
    expect(activationProofValid(key, proof, 'webhook', cfg, 'rotated-secret-enc')).toBe(false);
  });
  it('registered in the central connector catalogue, OFF, sealed secret', () => {
    for (const k of ['custom', 'webhooks']) {
      const t = CONNECTOR_TEMPLATES.find((x) => x.key === k)!;
      expect(t).toBeDefined();
      expect(t.secrets).toEqual(['secret']);
      expect(t.configDefaults.enabled).toBe(false);
      expect(t.smokeChecks).toContain('test_connection');
    }
  });
  it('proof expires; pagination has no 100 cap; report rows carry no secret', async () => {
    const cfg = { id: 'd1' };
    const old = activationProof(key, 'webhook', cfg, 'enc', Date.now() - 1000);
    expect(activationProofValid(key, old, 'webhook', cfg, 'enc')).toBe(false);
    const pages = [Array.from({ length: 150 }, (_, i) => i), [150, 151]];
    let call = 0;
    const all = await collectPages(async () => ({ items: pages[call]!, nextCursor: call++ === 0 ? 'c' : null }));
    expect(all).toHaveLength(152);
    expect(redactConnectorPayload({ secret: 'x', ok: 1 })).toEqual({ secret: '[redacted]', ok: 1 });
    const rows = connectorReportRows({ custom: { enabled: false, deadLetters: 2 } });
    expect(JSON.stringify(rows)).not.toMatch(/secret_enc|proof/i);
  });
  it('SSRF literal screen and DLQ decision', () => {
    expect(literalHostRefused('https://10.0.0.1/hook')).not.toBeNull();
    expect(retryDecision({ http: 500, attempt: 5 }).action).toBe('dead_letter');
  });
});

import { mapInboundRow, inboundConflictDecision, collectInboundPages } from "../src/integrations/framework/connector-package";
import { readFileSync } from "node:fs";
describe("packages 6/9 audit completion", () => {
  it("central catalogue tab 2, OFF, ar/en", () => {
    for (const k of ["custom", "webhooks"]) {
      const e = connectorPackage(k)!;
      expect(e.tab).toBe(2); expect(e.tabKey).toBe("messaging_notifications");
      expect(e.defaultEnabled).toBe(false); expect(e.labelAr.length).toBeGreaterThan(0);
      expect(e.fieldMap.length).toBeGreaterThan(0);
    }
  });
  it("inbound custom field map + FK + conflict policies", () => {
    const fm = [{ source: "data.id", target: "external_id", required: true },
      { source: "data.dest", target: "destination_id", fk_entity: "outbound_destination", required: true },
      { source: "data.name", target: "name", transform: "trim" as const }];
    const ok = mapInboundRow(fm, { data: { id: "x1", dest: "ext-9", name: "  A " } },
      (_e, id) => (id === "ext-9" ? "local-uuid" : null));
    expect(ok.error).toBeUndefined();
    expect(ok.mapped).toEqual({ external_id: "x1", destination_id: "local-uuid", name: "A" });
    expect(mapInboundRow(fm, { data: { id: "x1", dest: "nope" } }, () => null).error).toContain("unresolved");
    expect(inboundConflictDecision("manual", { local: { name: "B" } }, { name: "A" })).toBe("conflict");
    expect(inboundConflictDecision("external_wins", { local: { name: "B" } }, { name: "A" })).toBe("applied");
    expect(inboundConflictDecision("local_wins", { local: { name: "B" } }, { name: "A" })).toBe("skipped");
    expect(inboundConflictDecision("newest_wins", { local: { name: "B" },
      provider_updated_at: "2026-01-02T00:00:00Z", local_updated_at: "2026-01-01T00:00:00Z" }, { name: "A" })).toBe("applied");
  });
  it("inbound pagination follows every page, no 100 cap", async () => {
    let n = 0;
    const r = await collectInboundPages(async () => (++n <= 5
      ? { items: Array.from({ length: 100 }, (_, i) => n * 100 + i), next: n < 5 ? `c${n}` : null }
      : { items: [], next: null }));
    expect(r.items.length).toBe(500); expect(r.pages).toBe(5);
  });
  it("migration: settings_registry tab 2 OFF, one automation_event_outbox, inbound FK, FORCE RLS", () => {
    const sql = readFileSync(new URL("../prisma/migrations/9999893_custom_webhooks_audit_completion/migration.sql", import.meta.url), "utf8");
    expect(sql).toContain("settings_registry");
    expect(sql).toContain('"tab": 2');
    expect(sql).toContain("automation_event_outbox");
    expect(sql).toContain("outbound_delivery_enqueue");
    expect(sql).toContain("REFERENCES public.outbound_destinations(id)");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).not.toContain("process.env");
  });
});
