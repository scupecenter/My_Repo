import { describe, expect, it } from 'vitest';
import { PLC_NOTIFICATION_DEFAULTS, plcEscalationDue, plcMaskNotificationValue, plcNotificationPlan } from '../src/notifications/plc-notification-surface.rules';

const cand = [{ recipient_id: 'u1', root_event_id: 'e1', channel: 'in_app', template: 'gate_due', event: 'gate_due' as const }];
describe('PLC-130 notification surface (off by default)', () => {
  it('off creates nothing; on creates once and redelivery does not duplicate', () => {
    expect(PLC_NOTIFICATION_DEFAULTS.enabled).toBe(false);
    expect(plcNotificationPlan({}, cand, []).create).toEqual([]);
    const first = plcNotificationPlan({ enabled: true, channels: ['in_app'] }, cand, []);
    expect(first.create).toEqual(['u1:e1:in_app:gate_due']);
    expect(plcNotificationPlan({ enabled: true, channels: ['in_app'] }, cand, first.create).skipped_duplicates).toEqual(first.create);
    expect(plcNotificationPlan({ enabled: true, channels: ['email'] }, cand, []).create).toEqual([]);
  });
  it('escalation only after SLA; sensitive values masked', () => {
    expect(plcEscalationDue('2026-12-14T00:00:00Z', 24, new Date('2026-12-14T12:00:00Z'))).toBe(false);
    expect(plcEscalationDue('2026-12-14T00:00:00Z', 24, new Date('2026-12-15T01:00:00Z'))).toBe(true);
    expect(plcMaskNotificationValue('secret', true)).toBe('•••');
  });
});
