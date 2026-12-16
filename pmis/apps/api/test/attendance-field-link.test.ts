import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  attendanceClockInFieldSchema,
  attendanceFieldAskDraftSchema,
  attendanceFieldLinkConfigSchema,
  attendanceFieldLinkSchema,
} from '../src/attendance/attendance-field-link.service';

const uuid = '00000000-0000-4000-8000-0000000000a1';

/** ISDP-07 (migration 9957): the field-link bodies the doors accept. */
describe('attendance field link body', () => {
  it('accepts explicit task, Permit to Work, contractors team, EHS photo and team count with an idempotency key', () => {
    const b = attendanceFieldLinkSchema.parse({
      task_id: uuid, ptw_record_id: uuid, team_record_id: uuid, ehs_attachment_id: uuid,
      team_count: 4, client_action_id: 'act-link-1', source: 'offline',
    });
    expect(b.team_count).toBe(4);
    expect(b.source).toBe('offline');
  });
  it('refuses a team count out of range, a bad source and unknown fields', () => {
    expect(() => attendanceFieldLinkSchema.parse({ team_count: 0 })).toThrow();
    expect(() => attendanceFieldLinkSchema.parse({ team_count: 501 })).toThrow();
    expect(() => attendanceFieldLinkSchema.parse({ source: 'gps' })).toThrow();
    expect(() => attendanceFieldLinkSchema.parse({ latitude: 1 })).toThrow();
  });
  it('accepts the atomic clock-in plus link body', () => {
    const b = attendanceClockInFieldSchema.parse({
      site_id: uuid, latitude: 32.8872, longitude: 13.1913, accuracy_m: 8,
      captured_at: '2026-12-15T08:00:00+02:00', client_action_id: 'act-punch-1',
      task_id: uuid, ptw_record_id: uuid, team_record_id: uuid, ehs_attachment_id: uuid, team_count: 4,
      link_client_action_id: 'act-link-1', source: 'mobile',
    });
    expect(b.link_client_action_id).toBe('act-link-1');
  });
});

describe('attendance field link settings body', () => {
  it('accepts the complete settings an admin activates, off by default in SQL', () => {
    const c = attendanceFieldLinkConfigSchema.parse({
      enabled: true, require_task: true, require_site: true, require_ptw: true, require_contractor_team: true,
      require_ptw_valid_on_punch_date: true, require_team_active: true,
      require_ehs_photo: true, require_team_count: true, max_team_count: 100, link_window_days: 7,
      offline_enabled: true, notify_on_link: false, notify_out_of_range: true,
      auto_flag_out_of_range: true, distance_report_enabled: true, ai_draft_enabled: false,
      reason: 'activate field clock-in linking',
    });
    expect(c.max_team_count).toBe(100);
  });
  it('bounds the team maximum and the link window, and needs a reason', () => {
    expect(() => attendanceFieldLinkConfigSchema.parse({ max_team_count: 999, reason: 'too wide' })).toThrow();
    expect(() => attendanceFieldLinkConfigSchema.parse({ link_window_days: 99, reason: 'too wide' })).toThrow();
    expect(() => attendanceFieldLinkConfigSchema.parse({ enabled: true })).toThrow();
  });
  it('the Ask draft range must not run backwards', () => {
    expect(attendanceFieldAskDraftSchema.parse({ from: '2026-12-01', to: '2026-12-15' }).to).toBe('2026-12-15');
    expect(() => attendanceFieldAskDraftSchema.parse({ from: '2026-12-15', to: '2026-12-01' })).toThrow();
  });
});

describe('attendance field link migration 9957', () => {
  const sql = readFileSync(join(__dirname, '..', '..', '..', 'db/sql/9957_attendance_field_link.sql'), 'utf8');
  const mirror = readFileSync(join(__dirname, '..', 'prisma/migrations/9957_attendance_field_link/migration.sql'), 'utf8');
  it('is byte-identical to its prisma mirror and off by default', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('"enabled": false');
    expect(sql).toContain('attendance_field_options');
    expect(sql).toContain("register_key = 'permit_to_work'");
    expect(sql).toContain("record_type = 'team'");
    expect(sql).toContain("'by_ptw'");
    expect(sql).toContain("'by_team'");
    expect(sql).toContain('attendance_field_linked');
    expect(sql).not.toContain('corrective_work_orders');
  });
});
