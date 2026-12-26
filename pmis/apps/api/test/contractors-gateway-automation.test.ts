import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GATEWAY_EVENTS, GATEWAY_SETTINGS_DEFAULTS, GATEWAY_SETTING_KEYS,
  gatewayEchoRefusal, gatewayEventSubject, gatewayOccurrenceKey,
  gatewayRouteRoles, gatewayWriteRefusal, normalizeGatewaySettings,
  planGatewayNotices, rejectSubmission,
  type GatewaySettings, type GatewaySubject,
} from '../src/contractors/gateway-automation.rules';

/**
 * Contractors/vendors gateway carrier 3 acceptance: automation events
 * (one outbox occurrence, dedupe/echo guard), specialization routing,
 * the rejection loop, reminder/escalation planning, the complete
 * settings set (OFF until activation) and the portal write guards —
 * isolation A/B, unassigned, forbidden field, invalid date, infected
 * file, suspended company, and the full mobile scenario end to end.
 * Pure checks + the migration contract as text; the live doors are the
 * existing automation_emit_event outbox and settings-engine (4297/9640).
 */
const root = join(__dirname, '..', '..', '..');
const migration = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '999691_contractors_gateway_automation', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '999691_contractors_gateway_automation.sql'), 'utf8');
const service = readFileSync(join(__dirname, '..', 'src', 'contractors', 'gateway-automation.service.ts'), 'utf8');
const tower = readFileSync(join(__dirname, '..', 'src', 'automation-tower', 'automation-tower.service.ts'), 'utf8');
const e2e = readFileSync(join(root, 'apps', 'web', 'e2e', 'contractors-gateway.spec.ts'), 'utf8');

const ON: GatewaySettings = { ...GATEWAY_SETTINGS_DEFAULTS, enabled: true, access_expiry_alert_days: 7 };
const subj = (over: Partial<GatewaySubject> = {}): GatewaySubject => ({
  company_id: 'company-a', assignment_id: 'asg-1', specialization: 'qc', ...over,
});
const actorA = { company_id: 'company-a', company_state: 'active' as const, assignment_ids: ['asg-1'] };
const write = (over: Record<string, unknown> = {}) => gatewayWriteRefusal({
  cfg: ON, actor: actorA, target_company_id: 'company-a', assignment_id: 'asg-1',
  todayIso: '2026-12-24', ...over,
} as Parameters<typeof gatewayWriteRefusal>[0]);

describe('gateway events: one occurrence, dedupe + echo guard', () => {
  it('the catalogue covers assignment/due/overdue/delivery/accept/reject/document/date/access/lock/cancel', () => {
    expect(GATEWAY_EVENTS).toEqual([
      'assignment_created', 'assignment_due', 'assignment_overdue', 'submission_delivered',
      'submission_accepted', 'submission_rejected', 'document_uploaded', 'date_suggested',
      'date_approved', 'access_expiring', 'access_locked', 'assignment_cancelled', 'company_suspended',
    ]);
  });

  it('the same occurrence from any layer is ONE key; a new version is a new occurrence', () => {
    const a = gatewayOccurrenceKey('submission_delivered', subj({ submission_id: 'sub-1', version: 2 }));
    const b = gatewayOccurrenceKey('submission_delivered', subj({ submission_id: 'sub-1', version: 2 }));
    const c = gatewayOccurrenceKey('submission_delivered', subj({ submission_id: 'sub-1', version: 3 }));
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(gatewayEventSubject('submission_delivered', subj({ submission_id: 'sub-1', version: 2 })).occurrence_key).toBe(a);
  });

  it('echo guard: automation output, unknown events and cross-company emits are refused', () => {
    expect(gatewayEchoRefusal('assignment_due', subj(), 'contractors_gateway_automation')).toMatch(/echo/);
    expect(gatewayEchoRefusal('made_up_event', subj(), 'contractors_gateway')).toMatch(/unknown/);
    expect(gatewayEchoRefusal('assignment_due', subj({ actor_company_id: 'company-b' }), 'contractors_gateway')).toMatch(/isolation/);
    expect(gatewayEchoRefusal('assignment_due', subj({ actor_company_id: 'company-a' }), 'contractors_gateway')).toBeNull();
  });

  it('the service emits through the ONE existing intake and keeps no queue/cron of its own', () => {
    expect(service).toContain('automation_emit_event');
    expect(service).toContain('settings_resolve');
    expect(service).not.toMatch(/setInterval|@Cron|new Queue/);
    expect(tower).toContain('contractors_gateway');
    expect(tower).toContain('towerSummary');
  });
});

describe('automatic routing by specialization', () => {
  it('QC/Acceptance/Snag -> QC_GENERAL; sensitive -> QA_ASSURANCE and wins', () => {
    for (const s of ['qc', 'acceptance', 'snag'] as const) {
      expect(gatewayRouteRoles('submission_delivered', subj({ specialization: s }))).toEqual(['QC_GENERAL']);
    }
    expect(gatewayRouteRoles('submission_delivered', subj({ specialization: 'qc', sensitive: true }))).toEqual(['QA_ASSURANCE']);
    expect(gatewayRouteRoles('submission_accepted', subj({ specialization: 'snag', sensitive: true }))).toEqual(['QA_ASSURANCE']);
  });

  it('CW dates -> CW_TL, TE dates -> TE_TL, financial/IPC -> FIN_ADVISOR + PM', () => {
    expect(gatewayRouteRoles('date_suggested', subj({ specialization: 'cw' }))).toEqual(['CW_TL']);
    expect(gatewayRouteRoles('date_approved', subj({ specialization: 'cw' }))).toEqual(['CW_TL']);
    expect(gatewayRouteRoles('date_suggested', subj({ specialization: 'te' }))).toEqual(['TE_TL']);
    expect(gatewayRouteRoles('document_uploaded', subj({ specialization: 'financial' }))).toEqual(['FIN_ADVISOR', 'PM']);
    expect(gatewayRouteRoles('submission_delivered', subj({ specialization: 'ipc' }))).toEqual(['FIN_ADVISOR', 'PM']);
  });
});

describe('rejection loop preserves the previous version', () => {
  it('reject stamps the reason on the delivered version and reopens version+1', () => {
    const out = rejectSubmission(
      [{ version: 1, state: 'rejected', rejection_reason: 'old' }, { version: 2, state: 'delivered', delivered_at: '2026-12-20' }],
      'Photos do not show the earthing', '2026-12-24T10:00:00Z');
    expect(out.history).toHaveLength(2);
    expect(out.history[1]).toMatchObject({ version: 2, state: 'rejected', rejection_reason: 'Photos do not show the earthing' });
    expect(out.reopened).toEqual({ version: 3, state: 'open' });
    expect(out.event).toBe('submission_rejected');
  });

  it('a reasonless rejection and a stale decision are refused', () => {
    expect(() => rejectSubmission([{ version: 1, state: 'delivered' }], '  ', '2026-12-24')).toThrow(/reason/);
    expect(() => rejectSubmission([{ version: 1, state: 'accepted' }], 'too late now', '2026-12-24')).toThrow(/delivered/);
    expect(() => rejectSubmission([], 'nothing there', '2026-12-24')).toThrow(/delivered/);
  });
});

describe('reminder + escalation planning (Tower/daily evaluation, no gateway cron)', () => {
  const rows = [
    { assignment_id: 'due-soon', company_id: 'company-a', specialization: 'cw' as const, due_at: '2026-12-26', state: 'open' as const },
    { assignment_id: 'late', company_id: 'company-a', specialization: 'te' as const, due_at: '2026-12-20', state: 'open' as const },
    { assignment_id: 'very-late', company_id: 'company-b', specialization: 'ipc' as const, due_at: '2026-12-10', state: 'open' as const },
    { assignment_id: 'done', company_id: 'company-a', specialization: 'qc' as const, due_at: '2026-12-10', state: 'accepted' as const },
    { assignment_id: 'expiring', company_id: 'company-a', specialization: 'qc' as const, due_at: '2027-02-01', state: 'open' as const, access_expires_at: '2026-12-30' },
  ];

  it('plans due, overdue, escalated (PM joins) and access-expiry notices; terminal rows plan nothing', () => {
    const planned = planGatewayNotices(rows, '2026-12-24', ON);
    const byTarget = (id: string) => planned.filter((n) => n.subject.assignment_id === id);
    expect(byTarget('due-soon').map((n) => n.event)).toEqual(['assignment_due']);
    expect(byTarget('due-soon')[0]!.route_roles).toEqual(['CW_TL']);
    expect(byTarget('late').map((n) => n.event)).toEqual(['assignment_overdue']);
    expect(byTarget('very-late')).toHaveLength(2); // overdue + escalation
    expect(byTarget('very-late')[1]!.route_roles).toEqual(['FIN_ADVISOR', 'PM']);
    expect(byTarget('done')).toEqual([]);
    expect(byTarget('expiring').map((n) => n.event)).toEqual(['access_expiring']);
  });

  it('planning twice yields identical occurrence keys (one event fires once); OFF plans nothing', () => {
    const a = planGatewayNotices(rows, '2026-12-24', ON).map((n) => n.occurrence_key);
    const b = planGatewayNotices([...rows, ...rows], '2026-12-24', ON).map((n) => n.occurrence_key);
    expect(b).toEqual(a);
    expect(planGatewayNotices(rows, '2026-12-24', GATEWAY_SETTINGS_DEFAULTS)).toEqual([]);
  });
});

describe('settings: complete set, OFF until activation, one registry declaration per key', () => {
  it('shipped defaults are off/manual; the named keys exist', () => {
    expect(GATEWAY_SETTINGS_DEFAULTS).toMatchObject({
      enabled: false, unlock_trigger: 'manual', auto_freeze_on_po_close: false,
      auto_revoke_when_no_active_po: false, require_gps_for_qc_photos: false,
      access_expiry_alert_days: 0,
    });
    expect(Object.values(GATEWAY_SETTING_KEYS)).toContain('portal.unlock_trigger');
    expect(Object.values(GATEWAY_SETTING_KEYS)).toContain('portal.auto_freeze_on_po_close');
    expect(Object.values(GATEWAY_SETTING_KEYS)).toContain('portal.auto_revoke_when_no_active_po');
    expect(Object.values(GATEWAY_SETTING_KEYS)).toContain('portal.require_gps_for_qc_photos');
    expect(normalizeGatewaySettings({ enabled: 'yes', access_expiry_alert_days: 999, unlock_trigger: 'bogus' }))
      .toMatchObject({ enabled: false, access_expiry_alert_days: 90, unlock_trigger: 'manual' });
    expect(normalizeGatewaySettings({ enabled: true, unlock_trigger: 'po_issued' }))
      .toMatchObject({ enabled: true, unlock_trigger: 'po_issued' });
  });

  it('migration and db/sql mirror are byte-identical; every key declared + seeded OFF; QA role seeded', () => {
    expect(mirror).toBe(migration);
    for (const key of Object.values(GATEWAY_SETTING_KEYS)) {
      expect(migration).toContain(`('${key}', 'contractors'`);
      expect(migration).toContain(`'${key}'`);
    }
    expect(migration).toContain("('portal.enabled', 'false'::jsonb");
    expect(migration).toContain("'QA_ASSURANCE'");
    expect(migration).toContain('admin_save_setting');
    expect(migration).not.toMatch(/CREATE TABLE|pg_cron|CREATE.*QUEUE/i);
  });
});

describe('acceptance guards', () => {
  it('isolation A/B: company A cannot write company B work, and vice versa', () => {
    expect(write({ target_company_id: 'company-b' })).toBe('cross_company');
    expect(gatewayWriteRefusal({
      cfg: ON, actor: { company_id: 'company-b', company_state: 'active', assignment_ids: ['asg-9'] },
      target_company_id: 'company-a', assignment_id: 'asg-1', todayIso: '2026-12-24',
    })).toBe('cross_company');
    expect(write()).toBeNull();
  });

  it('unassigned work, forbidden fields and impossible/past dates are refused', () => {
    expect(write({ assignment_id: 'asg-other' })).toBe('not_assigned');
    expect(write({ fields: { approved_amount: 10 } })).toBe('forbidden_field');
    expect(write({ fields: { company_id: 'company-b' } })).toBe('forbidden_field');
    expect(write({ suggested_date: '2026-13-40' })).toBe('invalid_date');
    expect(write({ suggested_date: '2026-12-01' })).toBe('invalid_date');
    expect(write({ suggested_date: '2027-01-15' })).toBeNull();
  });

  it('infected/pending files and GPS-less QC photos (when required) are refused', () => {
    expect(write({ file: { scan: 'infected' } })).toBe('infected_file');
    expect(write({ file: { scan: 'pending' } })).toBe('infected_file');
    const gpsCfg = { ...ON, require_gps_for_qc_photos: true };
    expect(write({ cfg: gpsCfg, file: { scan: 'clean', is_qc_photo: true, gps: null } })).toBe('gps_required');
    expect(write({ cfg: gpsCfg, file: { scan: 'clean', is_qc_photo: true, gps: { lat: 32.9, lng: 13.2 } } })).toBeNull();
  });

  it('suspended/frozen companies and a switched-off gateway write nothing', () => {
    expect(write({ actor: { ...actorA, company_state: 'suspended' } })).toBe('company_suspended');
    expect(write({ actor: { ...actorA, company_state: 'frozen' } })).toBe('company_frozen');
    expect(write({ cfg: GATEWAY_SETTINGS_DEFAULTS })).toBe('gateway_off');
  });
});

describe('full mobile scenario, end to end', () => {
  it('assign -> remind -> deliver (QC photo+GPS) -> reject with reason -> redeliver -> accept; one event each', () => {
    const cfg = { ...ON, require_gps_for_qc_photos: true };
    const events: string[] = [];
    const emit = (e: (typeof GATEWAY_EVENTS)[number], s: GatewaySubject) => {
      expect(gatewayEchoRefusal(e, s, 'contractors_gateway')).toBeNull();
      events.push(gatewayOccurrenceKey(e, s));
    };
    // 1. Assignment lands on the company phone.
    emit('assignment_created', subj());
    // 2. Reminder inside the window, routed to the CW lead for a CW date.
    const planned = planGatewayNotices(
      [{ assignment_id: 'asg-1', company_id: 'company-a', specialization: 'cw', due_at: '2026-12-26', state: 'open' }],
      '2026-12-24', cfg);
    expect(planned[0]).toMatchObject({ event: 'assignment_due', route_roles: ['CW_TL'] });
    emit('assignment_due', planned[0]!.subject);
    // 3. Mobile delivery: clean QC photo with GPS passes; without GPS it is refused.
    expect(gatewayWriteRefusal({
      cfg, actor: actorA, target_company_id: 'company-a', assignment_id: 'asg-1', todayIso: '2026-12-24',
      file: { scan: 'clean', is_qc_photo: true, gps: null },
    })).toBe('gps_required');
    expect(gatewayWriteRefusal({
      cfg, actor: actorA, target_company_id: 'company-a', assignment_id: 'asg-1', todayIso: '2026-12-24',
      file: { scan: 'clean', is_qc_photo: true, gps: { lat: 32.9, lng: 13.2 } },
    })).toBeNull();
    emit('document_uploaded', subj({ document_id: 'doc-1' }));
    emit('submission_delivered', subj({ submission_id: 'sub-1', version: 1 }));
    // 4. Rejection preserves v1 and reopens v2; redelivery is a new occurrence.
    const loop = rejectSubmission([{ version: 1, state: 'delivered' }], 'Earthing photo missing', '2026-12-25');
    expect(loop.history[0]).toMatchObject({ state: 'rejected', rejection_reason: 'Earthing photo missing' });
    emit('submission_rejected', subj({ submission_id: 'sub-1', version: 1 }));
    emit('submission_delivered', subj({ submission_id: 'sub-1', version: loop.reopened.version }));
    // 5. Acceptance routes QC -> QC_GENERAL; every occurrence fired exactly once.
    expect(gatewayRouteRoles('submission_accepted', subj())).toEqual(['QC_GENERAL']);
    emit('submission_accepted', subj({ submission_id: 'sub-1', version: 2 }));
    expect(new Set(events).size).toBe(events.length);
    expect(events).toHaveLength(7);
  });

  it('the existing web E2E suite carries the gateway spec on the shared helpers', () => {
    expect(e2e).toContain("from './helpers'");
    expect(e2e).toContain('contractors');
  });
});
