import { describe, expect, it } from 'vitest';
import { resolveAsk } from '../src/ask/ask-intents';
import { citationsOf, loadAiInterface, recordHref, redactSensitive, verifyCitations } from '../src/ask/ai-interface';
import { modelPayload } from '../src/ask/ask-model';

describe('Ask unification (AI/Ask independence)', () => {
  it('remainder strips every engine keyword occurrence, including digest (ISO-DEEP-E-PROB-14 carry)', () => {
    expect(resolveAsk('find report report weekly GM117')).toEqual({ engine: 'report', term: 'GM117' });
    expect(resolveAsk('view view overdue sites')).toEqual({ engine: 'view', name: 'overdue sites' });
    const r = resolveAsk('digest digest overdue');
    expect(r.engine).toBe('digest');
  });
  it('citation hrefs are real record screens, never generic search', () => {
    expect(recordHref('company', 'c1')).toBe('/companies/c1');
    expect(recordHref('register-record', 'r1', [{ code: 'register_key', value: 'procurement' }])).toBe('/registers/procurement/records/r1');
    expect(citationsOf([{ entity: 'company', id: 'c1', display: 'Acme', href: '/companies/c1' }])).toEqual([{ href: '/companies/c1', label: 'Acme' }]);
  });
  it('citations are verified server-side against records actually read', () => {
    const v = verifyCitations('See [company:c1] and [company:secret].', [{ entity: 'company', id: 'c1' }]);
    expect(v.text).toContain('[company:c1]');
    expect(v.text).not.toContain('secret');
    expect(v.removed).toEqual(['[company:secret]']);
    expect(v.cited).toEqual(['company:c1']);
  });
  it('redaction masks emails, phones, IBANs, card runs and long tokens by pattern', () => {
    const out = redactSensitive('mail a.b@example.com call +218 91 234 5678 iban LY83 0020 1234 5678 9012 3456 card 4111 1111 1111 1111 tok abcdefghijklmnopqrstuvwxyz0123456789 site GM117');
    expect(out).not.toContain('example.com');
    expect(out).not.toContain('234 5678');
    expect(out).not.toContain('4111');
    expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz');
    expect(out).toContain('GM117');
  });
  it('redaction also masks bearer tokens and key=value secrets, and the model payload question is redacted', () => {
    const out = redactSensitive('Authorization: Bearer abc.def.ghi password=hunter2secret');
    expect(out).not.toContain('abc.def.ghi');
    expect(out).not.toContain('hunter2secret');
    const payload = modelPayload('mail a.b@example.com about GM117', []);
    expect(JSON.stringify(payload)).not.toContain('example.com');
    expect(JSON.stringify(payload)).toContain('GM117');
  });
  it('the AiInterface is graceful while the AI carrier is absent', async () => {
    await expect(loadAiInterface(null)).resolves.toBeNull();
    await expect(loadAiInterface({ get: () => { throw new Error('absent'); } })).resolves.toBeNull();
  });
});
