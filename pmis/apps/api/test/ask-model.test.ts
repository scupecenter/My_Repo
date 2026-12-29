import { describe, expect, it } from 'vitest';
import { modelPayload, parseModelReply } from '../src/ask/ask-model';

describe('Ask model contract (INT-04: no env allowlist, no direct model call)', () => {
  it('payload carries the question and screen fields only', () => {
    const p = modelPayload('sites in Tripoli?', [{ key: 'city', type: 'string', label_en: 'City' }]);
    expect(p.task).toBe('workspace_ask_query');
    expect(JSON.stringify(p)).toContain('Tripoli');
  });
  it('parses a strict contract reply and refuses anything else', () => {
    expect(parseModelReply('{"none":true,"note":"no"}')).toEqual({ kind: 'none', note: 'no' });
    expect(() => parseModelReply('{"screen":"sites"}')).toThrow();
  });
});
