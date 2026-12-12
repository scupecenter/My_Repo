import { describe, expect, it } from 'vitest';
import { buildUnsubscribeFooter, generateUnsubscribeToken, hashUnsubscribeToken, unsubscribePath } from '../src/reports/report-subscriptions.tokens';
import { parseMailFooterQuery, parseSubscribeBody, parseUnsubscribeBody } from '../src/reports/report-subscriptions.schema';

/** C1-12 (migration 10303): the unsubscribe token and the mail footer, pure. */
describe('unsubscribe token', () => {
  it('issues a random token and only its hash is stored', () => {
    const a = generateUnsubscribeToken();
    const b = generateUnsubscribeToken();
    expect(a.token).not.toBe(b.token);
    expect(a.tokenHash).toBe(hashUnsubscribeToken(a.token));
    expect(a.tokenHash).not.toContain(a.token);
    expect(a.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.token).toMatch(/^[0-9a-f]{64}$/);
  });

  it('builds the footer with the signed link, bilingual, and the pause link when asked', () => {
    const footer = buildUnsubscribeFooter({ enabled: true, footerEn: 'Stop:', footerAr: 'أوقف:', token: 'abc123', pauseToken: 'pause99' });
    expect(footer).toContain('{{app_url}}/reports/unsubscribe/abc123');
    expect(footer).toContain('Stop:');
    expect(footer).toContain('أوقف:');
    expect(footer).toContain('{{app_url}}/reports/unsubscribe/pause99?action=pause');
    expect(buildUnsubscribeFooter({ enabled: false, footerEn: 'Stop:', footerAr: 'أوقف:', token: 'abc123' })).toBe('');
    expect(unsubscribePath('abc123')).toBe('/reports/unsubscribe/abc123');
  });
});

describe('subscription input', () => {
  it('accepts a schedule id and a channel, and refuses a bad id or an unknown action', () => {
    const id = '11111111-2222-3333-4444-555555555555';
    expect(parseSubscribeBody({ schedule_id: id })).toEqual({ schedule_id: id, channel: 'mail' });
    expect(parseSubscribeBody({ schedule_id: id, channel: 'in_app' }).channel).toBe('in_app');
    expect(() => parseSubscribeBody({ schedule_id: 'not-a-uuid' })).toThrow();
    expect(() => parseSubscribeBody({})).toThrow();
    expect(parseUnsubscribeBody({ action: 'pause' }).action).toBe('pause');
    expect(() => parseUnsubscribeBody({ action: 'delete' })).toThrow();
    expect(parseMailFooterQuery({ schedule_id: id, user_id: id }).schedule_id).toBe(id);
    expect(() => parseMailFooterQuery({ schedule_id: id })).toThrow();
  });
});
