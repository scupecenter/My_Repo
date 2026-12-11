import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** C1-6 (migrations 10281, 10282, 10283): instant alerts, SMS and Slack/Teams/WhatsApp channels. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const read = (n: string) => readFileSync(join(__dirname, '..', 'prisma', 'migrations', n, 'migration.sql'), 'utf8');
const mirror = (n: string) => readFileSync(join(root, 'db', 'sql', `${n}.sql`), 'utf8');
const a = read('10281_report_instant_alerts');
const s = read('10282_report_sms_channel');
const c = read('10283_report_chat_channels');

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
    expect(a).toContain('CREATE TABLE IF NOT EXISTS report_alert_hits');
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

describe('SMS channel 10282', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('10282_report_sms_channel')).toBe(s);
  });
  it('seeds the switch OFF by default with short templates and a monthly cap', () => {
    expect(s).toContain(`'notifications.sms'`);
    expect(s).toContain(`"enabled": false`);
    expect(s).toContain('monthly_cap_per_recipient');
    expect(s).toContain('report_alert_sms');
  });
  it('keeps an explicit opt-in per number and a delivery log with a phone snapshot', () => {
    expect(s).toContain('CREATE TABLE IF NOT EXISTS sms_opt_ins');
    expect(s).toContain('CREATE TABLE IF NOT EXISTS sms_deliveries');
    expect(s).toContain('phone_snapshot');
    expect(s).toContain(`'pending', 'sent', 'failed'`);
    expect(s).toContain('sms_send_test');
    expect(s).toContain('sms_send_alert');
    expect(s).toContain('sms_mark');
  });
  it('never stores a credential value: only the name of the stored secret', () => {
    expect(s).toContain('provider_secret_ref');
    expect(s.toLowerCase()).not.toContain('password');
    expect(s).not.toContain('secret_key');
    expect(s).not.toContain('api_key');
  });
  it('validates international numbers and honours the opt-in and the cap', () => {
    expect(s).toContain(`'^\\+[1-9][0-9]{6,14}$'`);
    expect(s).toContain('has not opted in');
    expect(s).toContain('monthly message cap');
  });
});

describe('Slack / Teams / WhatsApp channels 10283', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('10283_report_chat_channels')).toBe(c);
  });
  it('switches each channel separately, each OFF by default, with its own stop switch', () => {
    expect(c).toContain(`'notifications.channels'`);
    expect(c).toContain(`"enabled": false`);
    expect(c).toContain(`'slack', 'teams', 'whatsapp'`);
    expect(c).toContain('rate_limit_per_hour');
  });
  it('keeps a delivery log per channel and a recipient-to-channel link', () => {
    expect(c).toContain('CREATE TABLE IF NOT EXISTS channel_deliveries');
    expect(c).toContain('CREATE TABLE IF NOT EXISTS channel_recipient_prefs');
    expect(c).toContain('channel_send');
    expect(c).toContain('channel_test');
    expect(c).toContain('channel_mark');
    expect(c).toContain('channel_pref_save');
  });
  it('a failure in one channel never drops the others, and tells the owner', () => {
    expect(c).toContain('channel_delivery_failed');
    expect(c).toContain('The other channels are unaffected');
  });
  it('never stores a credential value: only the names of the stored secrets', () => {
    expect(c).toContain('secret_ref');
    expect(c.toLowerCase()).not.toContain('password');
    expect(c).not.toContain('api_key');
  });
});

describe('C1-6 shared rules', () => {
  it('every table is classified in the data-reset plan and every function is closed to PUBLIC', () => {
    for (const m of [a, s, c]) {
      expect(m).toContain('data_reset_plan()');
      expect(m).toContain('REVOKE ALL ON FUNCTION');
      expect(m).toContain('GRANT EXECUTE ON FUNCTION');
      expect(m).toContain('TO pmis_app');
    }
    expect(a).toContain(`'report_alert_hits'`);
    expect(a).toContain(`'report_alert_subscriptions'`);
    expect(s).toContain(`'sms_opt_ins'`);
    expect(s).toContain(`'sms_deliveries'`);
    expect(c).toContain(`'channel_deliveries'`);
    expect(c).toContain(`'channel_recipient_prefs'`);
  });
  it('uses generic names only', () => {
    for (const m of [a, s, c]) for (const name of ['GSDN', 'Al-Jeel', 'GECOL', 'HLC']) expect(m).not.toContain(name);
  });
});
