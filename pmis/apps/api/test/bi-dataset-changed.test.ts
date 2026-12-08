import { describe, expect, it } from 'vitest';
import { OUTBOUND_EVENT_KINDS, outboundDestinationSchema } from '../src/integrations/outbound.schema';

describe('bi_dataset_changed outbound event kind', () => {
  it('is one of the outbound event kinds, matching migration 1841', () => {
    expect(OUTBOUND_EVENT_KINDS).toContain('bi_dataset_changed');
  });

  it('passes the destination schema like any other kind', () => {
    const r = outboundDestinationSchema.safeParse({
      reason: 'Tell the warehouse',
      kind: 'webhook',
      label: 'BI sync',
      target: 'https://bi.example.test/hook',
      secret: 'a-very-long-secret-key',
      events: ['bi_dataset_changed'],
      registers: [],
      active: true,
    });
    expect(r.success).toBe(true);
  });

  it('still refuses an unknown kind', () => {
    const r = outboundDestinationSchema.safeParse({
      reason: 'Tell the warehouse',
      kind: 'webhook',
      label: 'BI sync',
      target: 'https://bi.example.test/hook',
      secret: 'a-very-long-secret-key',
      events: ['bi_everything'],
      registers: [],
      active: true,
    });
    expect(r.success).toBe(false);
  });
});
