import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** C1-6 (migration 10281): instant report alerts as one mode of the notifications engine. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const read = (n: string) => readFileSync(join(__dirname, '..', 'prisma', 'migrations', n, 'migration.sql'), 'utf8');
const mirror = (n: string) => readFileSync(join(root, 'db', 'sql', `${n}.sql`), 'utf8');
const a = read('10281_report_instant_alerts');

describe('instant alerts 10281', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('10281_report_instant_alerts')).toBe(a);
  });
  it('seeds the switch OFF by default with dwell, cooldown and a per-recipient rate limit', () => {
    expect(a).toContain(`'reports.instant_alerts'`);
    expect(a).toContain(`"enabled": false`);
    expect(a).toContain('default_dwell_seconds');
    expect(a).toContain('default_cooldown_seconds');
    expect(a).toContain('rate_limit_per_recipient_per_hour');
  });
  it('logs every hit apart from the scheduled delivery log, with dwell, cooldown, mute and rate limit', () => {
    expect(a).not.toContain('CREATE TABLE IF NOT EXISTS report_alert_hits'); // defined once by 0900 (#3989); merge after it
    expect(a).toContain('INSERT INTO public.report_alert_hits (mode, alert_key, report_key, value, status, recipients)');
    expect(a).toContain('CREATE TABLE IF NOT EXISTS report_alert_subscriptions');
    expect(a).toContain(`'muted'`);
    expect(a).toContain(`'throttled'`);
    expect(a).toContain(`'rate_limited'`);
    expect(a).toContain(`'pending'`);
    expect(a).toContain('report_alert_evaluate');
    expect(a).toContain('report_alert_hits_open_json');
    expect(a).toContain('report_alert_mute');
    expect(a).toContain('report_alert_subscribe');
  });
  it('fires through the one shared engine, never straight from a schedule', () => {
    expect(a).toContain(`notify_emit(`);
    expect(a).toContain(`'report_alert_instant'`);
    expect(a).toContain(`log_audit_write('report_alert_hit'`);
  });
});

describe('engine unification', () => {
  it('keeps no duplicate channel store: methods are decided by the notifications matrix', () => {
    for (const table of ['sms_opt_ins', 'sms_deliveries', 'channel_deliveries', 'channel_recipient_prefs']) {
      expect(a).not.toContain(table);
    }
    expect(a).toContain("mode 'instant'");
    expect(a).toContain('data_reset_plan()');
    expect(a).toContain('REVOKE ALL ON FUNCTION');
  });
});
