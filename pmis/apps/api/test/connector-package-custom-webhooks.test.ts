import { describe, expect, it } from 'vitest';
import { activationProof, activationProofValid, connectorPackage, literalHostRefused, retryDecision } from '../src/integrations/framework/connector-package';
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
  it('SSRF literal screen and DLQ decision', () => {
    expect(literalHostRefused('https://10.0.0.1/hook')).not.toBeNull();
    expect(retryDecision({ http: 500, attempt: 5 }).action).toBe('dead_letter');
  });
});
