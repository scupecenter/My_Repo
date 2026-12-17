/** PLC notification contract (carrier #3889): PLC-074/088/097/104. Pure. */
import { describe, expect, it } from 'vitest';
import {
  plcNotificationDecision,
  plcNotificationDedupeKey,
  plcNotificationGrouping,
} from '../src/notifications/plc-notification-contract';

const base = { recipientId: 'u1', rootEventId: 'e1', channel: 'in_app', templateCode: 'gate' };

describe('plc notification contract', () => {
  it('one notification per recipient/root/channel/template; redelivery is a noop', () => {
    const key = plcNotificationDedupeKey(base);
    expect(plcNotificationDecision({ ...base, kind: 'entry' }).decision).toBe('send');
    expect(plcNotificationDecision({ ...base, kind: 'entry', sentKeys: [key] }).decision).toBe('duplicate_noop');
    expect(plcNotificationDecision({ ...base, channel: 'email', kind: 'entry', sentKeys: [key] }).decision).toBe('send');
  });

  it('escalation is a new event only after its SLA', () => {
    expect(plcNotificationDecision({ ...base, rootEventId: 'e2', kind: 'escalation' }).decision).toBe('wait_sla');
    expect(plcNotificationDecision({ ...base, rootEventId: 'e2', kind: 'escalation', slaElapsed: true }).decision).toBe('send');
  });

  it('critical stays immediate, noise groups', () => {
    const g = plcNotificationGrouping([
      { recipientId: 'u1', templateCode: 'gate', critical: true },
      { recipientId: 'u1', templateCode: 'gate', critical: false },
      { recipientId: 'u1', templateCode: 'gate', critical: false },
    ]);
    expect(g.immediate).toHaveLength(1);
    expect(g.groups['u1:gate']).toHaveLength(2);
  });
});
