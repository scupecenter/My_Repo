import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** U-04 (migration 4430): the mirror is byte-identical and the migration keeps its promises. Source text only, no database needed. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021538_notification_deliveries', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021538_notification_deliveries.sql'), 'utf8');

describe('migration 4430 notification_deliveries', () => {
  it('has a byte-identical db/sql mirror', () => expect(mirror).toBe(mig));
  it('is additive: no drop of a table or column, no change to an existing grant', () => {
    expect(mig).not.toMatch(/DROP (TABLE|COLUMN)/i);
    expect(mig).not.toMatch(/ALTER TABLE (notifications|mail_outbox|push_subscriptions|outbound_deliveries)\s/i);
  });
  it('allows one row per notification and channel, over four channels and four statuses', () => {
    expect(mig).toContain('UNIQUE (notification_id, channel)');
    expect(mig).toContain("channel IN ('in_app', 'push', 'mail', 'webhook')");
    expect(mig).toContain("status IN ('queued', 'sent', 'failed', 'skipped')");
  });
  it('keeps the table out of the app role and registers it as a log for data reset', () => {
    expect(mig).toContain('REVOKE ALL ON notification_deliveries FROM PUBLIC');
    expect(mig).not.toMatch(/GRANT [A-Z, ]+ ON notification_deliveries TO pmis_app/);
    expect(mig).toContain("n2 || '''notification_deliveries'', '");
  });
  it('fires after the mail and webhook triggers, and never breaks the notifying change', () => {
    expect(mig).toContain('CREATE TRIGGER zz_notification_deliveries AFTER INSERT ON notifications');
    expect(mig).toContain('EXCEPTION WHEN others THEN');
  });
  it('gates the admin read on admin.settings', () => expect(mig).toContain("app_actor_is_admin('admin.settings', 'view')"));
});
describe('push sender', () => {
  it('marks the delivery row before the cursor moves', () => {
    const s = readFileSync(join(__dirname, '..', 'src', 'push', 'push.service.ts'), 'utf8');
    expect(s.indexOf('notification_delivery_push_mark')).toBeGreaterThan(0);
    expect(s.indexOf('notification_delivery_push_mark')).toBeLessThan(s.indexOf('SELECT push_mark('));
  });
});
