import { describe, expect, it } from 'vitest';
import { callModel } from '../src/ask/ask-model';
import { askModelHostAllowlisted, setAskModelHostsFromSettings } from '../src/common/host-allowlist';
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

describe('SET-18 Ask model hosts from settings_registry', () => {
  it('the stored list is the only allowlist; metadata stays refused', async () => {
    setAskModelHostsFromSettings(['LLM.Internal.', '169.254.169.254', 'metadata.google.internal']);
    expect(askModelHostAllowlisted('llm.internal')).toBe(true);
    expect(askModelHostAllowlisted('169.254.169.254')).toBe(false);
    expect(askModelHostAllowlisted('metadata.google.internal')).toBe(false);
    expect(askModelHostAllowlisted('other.internal')).toBe(false);
    await expect(callModel('https://169.254.169.254/latest/meta-data', { task: 'x' }))
      .rejects.toThrow('ask model: host not allowed');
    setAskModelHostsFromSettings([]);
    expect(askModelHostAllowlisted('llm.internal')).toBe(false);
  });
});
