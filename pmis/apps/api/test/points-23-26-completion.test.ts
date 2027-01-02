import { describe, expect, it } from 'vitest';
import { JobMonitorService } from '../src/jobs/job-monitor.service';
import { PushService } from '../src/push/push.service';

/** Points 23 and 26 completion (migration 99968): subscription actions, job monitor controls and bulk retry. */

function fakeDb(answers: Record<string, unknown>[]) {
  const calls: string[] = [];
  let i = 0;
  return {
    calls,
    tx: {
      $queryRaw: async (sql: { strings?: string[] }) => {
        calls.push((sql.strings ?? []).join('?'));
        const j = answers[Math.min(i, answers.length - 1)];
        i++;
        return [{ j }];
      },
    },
  };
}

describe('job monitor service (26)', () => {
  it('adds a retry preview from the stored base', async () => {
    const db = fakeDb([{ controls: { retry_base_minutes: 15, concurrency: 4 }, counts_24h: { ok: 1 } }]);
    const svc = new JobMonitorService(db as never);
    const out = await svc.monitor();
    expect(out.retry_preview).toHaveLength(5);
    expect((out.retry_preview as { delay_minutes: number }[])[0]!.delay_minutes).toBeGreaterThanOrEqual(15);
  });

  it('refuses bulk retry while automation is off', async () => {
    const db = fakeDb([{ controls: { automation_enabled: false, concurrency: 2 } }]);
    const svc = new JobMonitorService(db as never);
    await expect(svc.act({ action: 'retry_dead_mail', ids: ['123e4567-e89b-12d3-a456-426614174000'], reason: 'operator retry' }))
      .rejects.toMatchObject({ code: 'invalid_transition' });
  });

  it('retries dead mail through the existing carrier and reports per-id results', async () => {
    const db = fakeDb([{ controls: { automation_enabled: true, concurrency: 2 } }, {}, {}]);
    const svc = new JobMonitorService(db as never);
    const out = await svc.act({
      action: 'retry_dead_mail',
      ids: ['123e4567-e89b-12d3-a456-426614174000', 'not-a-uuid'],
      reason: 'operator retry',
    });
    expect(out.ok).toBe(1);
    expect(out.failed).toBe(1);
    expect(db.calls.some((c) => c.includes('mail_retry'))).toBe(true);
  });

  it('validates the controls before saving', async () => {
    const svc = new JobMonitorService(fakeDb([{}]) as never);
    await expect(svc.saveControls({
      automation_enabled: true, concurrency: 99, retry_base_minutes: 15,
      retry_max_attempts: 5, retention_days: 180, reason: 'too wide',
    })).rejects.toBeTruthy();
  });
});

describe('push subscription actions (23)', () => {
  it('removing a subscription needs an id and a reason', async () => {
    const svc = Object.create(PushService.prototype) as PushService;
    await expect(svc.adminDeleteSubscription({} as never, 'not-a-uuid', { reason: 'operator remove' }))
      .rejects.toMatchObject({ code: 'validation_failed' });
  });
});

describe('push test to one chosen subscription (23, 99968)', () => {
  it('targets the chosen subscription through push_test_targets_json and sends once', async () => {
    const svc = Object.create(PushService.prototype) as PushService & Record<string, unknown>;
    const id = '123e4567-e89b-12d3-a456-426614174000';
    const sqlSeen: string[] = [];
    svc.effective = { enabled: true };
    svc.refreshTransport = async () => ({ enabled: true });
    svc.registers = {
      call: async (_auth: unknown, sql: { strings?: string[] }) => {
        sqlSeen.push((sql.strings ?? []).join('?'));
        return { items: [{ id, endpoint: 'https://push.example/x', p256dh: 'p256dh-key', auth: 'auth-key' }] };
      },
    };
    const sentTo: string[] = [];
    svc.send = async (sub: { endpoint: string }) => { sentTo.push(sub.endpoint); return { statusCode: 201 }; };
    const out = await svc.testPush({ state: { isAdmin: true } } as never, { subscription_id: id });
    expect(out).toEqual({ sent: 1, failed: 0, browsers: 1 });
    expect(sentTo).toEqual(['https://push.example/x']);
    expect(sqlSeen.some((q) => q.includes('push_test_targets_json'))).toBe(true);
  });

  it('rejects a non-uuid subscription_id before any send', async () => {
    const svc = Object.create(PushService.prototype) as PushService;
    await expect(svc.testPush({ state: { isAdmin: true } } as never, { subscription_id: 'not-a-uuid' }))
      .rejects.toBeTruthy();
  });
});
