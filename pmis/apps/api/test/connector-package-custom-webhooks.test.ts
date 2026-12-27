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
