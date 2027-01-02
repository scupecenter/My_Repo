import { describe, expect, it } from 'vitest';
import {
  calendarWebhookAddress, channelDueForRenewal, channelTokenHash, channelTokenMatches,
  googleStopBody, googleWatchBody, newChannelToken, outlookSubscriptionBody,
  outlookSubscriptionRenewBody,
  parseGoogleNotification, parseOutlookNotifications,
} from '../src/calendar/calendar-webhooks';

/** Calendar provider push notifications (999810, package 37): pure builders/parsers. */
describe('calendar webhooks (999810)', () => {
  it('address requires an https public base, else pull only', () => {
    expect(calendarWebhookAddress(undefined)).toBeNull();
    expect(calendarWebhookAddress('http://example.com')).toBeNull();
    expect(calendarWebhookAddress('https://user:pass@example.com')).toBeNull();
    expect(calendarWebhookAddress('https://pmis.example.com/'))
      .toBe('https://pmis.example.com/api/v1/integrations/calendar/webhook');
  });

  it('channel token is random and only its hash is stored/compared', () => {
    const token = newChannelToken();
    expect(token.length).toBeGreaterThanOrEqual(32);
    expect(channelTokenMatches(token, channelTokenHash(token))).toBe(true);
    expect(channelTokenMatches('wrong', channelTokenHash(token))).toBe(false);
    expect(channelTokenMatches(token, 'not-a-hash')).toBe(false);
  });

  it('google watch/stop bodies carry id, address, token and ttl', () => {
    const body = googleWatchBody('chan-1', 'https://x.example/hook', 'tok', 1_000);
    expect(body).toMatchObject({ id: 'chan-1', type: 'web_hook', address: 'https://x.example/hook', token: 'tok' });
    expect(Number(body.expiration)).toBeGreaterThan(1_000);
    expect(googleStopBody('chan-1', 'res-1')).toEqual({ id: 'chan-1', resourceId: 'res-1' });
  });

  it('outlook subscription body carries resource, clientState and expiry', () => {
    const body = outlookSubscriptionBody('/me/events', 'https://x.example/hook', 'state-1', 0);
    expect(body).toMatchObject({
      changeType: 'created,updated,deleted', notificationUrl: 'https://x.example/hook',
      resource: '/me/events', clientState: 'state-1',
    });
    expect(String(body.expirationDateTime)).toContain('T');
  });

  it('outlook renewal body is the PATCH expiration only', () => {
    const body = outlookSubscriptionRenewBody(0);
    expect(Object.keys(body)).toEqual(['expirationDateTime']);
    expect(Date.parse(String(body.expirationDateTime))).toBeGreaterThan(0);
  });

  it('parses google headers and refuses missing channel/token', () => {
    const n = parseGoogleNotification({
      'x-goog-channel-id': 'chan-1', 'x-goog-channel-token': 'tok',
      'x-goog-resource-state': 'exists', 'x-goog-message-number': '7',
    });
    expect(n).toMatchObject({ provider: 'google', channel_id: 'chan-1', dedup_key: 'google:chan-1:7' });
    expect(parseGoogleNotification({ 'x-goog-channel-id': 'chan-1' })).toBeNull();
  });

  it('parses graph notifications with etag dedupe', () => {
    const out = parseOutlookNotifications({
      value: [{
        subscriptionId: 'sub-1', clientState: 'state-1', changeType: 'updated',
        resourceData: { id: 'ev-1', '@odata.etag': 'W/"abc"' },
      }, { subscriptionId: '', clientState: 'x' }],
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ provider: 'outlook', channel_id: 'sub-1', token: 'state-1' });
    expect(out[0]!.dedup_key).toContain('ev-1');
    expect(parseOutlookNotifications(null)).toEqual([]);
  });

  it('renewal is due when missing, expired or within a day', () => {
    const now = Date.parse('2026-12-27T00:00:00Z');
    expect(channelDueForRenewal(null, now)).toBe(true);
    expect(channelDueForRenewal('2026-12-27T12:00:00Z', now)).toBe(true);
    expect(channelDueForRenewal('2027-01-05T00:00:00Z', now)).toBe(false);
  });
});
