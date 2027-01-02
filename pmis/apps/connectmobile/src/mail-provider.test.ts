import { describe, expect, it } from 'vitest';
import { mailProviderCard } from './mail-provider';
import * as pkg from './index';

describe('mail provider mobile card (package 7)', () => {
  it('shows an enabled API provider with counts and no secret material', () => {
    const card = mailProviderCard({
      enabled: true, provider: 'resend', state: 'verified',
      counts: { queued: 1, sent_24h: 9, dead_24h: 0, suppressed_24h: 2 },
      verified_at: '2026-12-27T00:00:00Z', last_sent_at: null,
    });
    expect(card.is_api_provider).toBe(true);
    expect(card.provider_label_en).toBe('Resend');
    expect(card.state_label_ar).toBe('موثّق');
    expect(card.sent_24h).toBe(9);
    expect(JSON.stringify(card)).not.toMatch(/api_key|secret|webhook/i);
  });

  it('reads off/unknown as disabled (OFF by default)', () => {
    expect(mailProviderCard(null).state_label_en).toBe('Off');
    expect(mailProviderCard({ provider: 'nope', state: 'weird' }).is_api_provider).toBe(false);
  });
  it('is not a package export: the admin gate is the only consumer', () => {
    expect('mailProviderCard' in pkg).toBe(false);
    expect(typeof pkg.mobileAdminGate).toBe('function');
  });
});
