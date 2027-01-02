import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
import { csvCell, csvRow } from '../src/data-gaps/data-gaps.rules';

/**
 * Migration 202701021245, the complete data_gaps engine: seeded rules over
 * the ten domains and seven rule types, deduplicated findings from a real
 * scan, the lifecycle, settings with If-Match/reason/audit, asynchronous
 * scan requests on the one outbox, keyset paging with no cap and the
 * dashboard summary. The AI advisory layer never gates the engine.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let adminId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('data gaps engine (202701021245)', () => {
  it('seeds enabled rules covering all ten domains and seven rule types', async () => {
    const rows = (await db.query(
      `SELECT count(DISTINCT domain)::int AS domains, count(DISTINCT rule_type)::int AS types,
              count(*) FILTER (WHERE enabled)::int AS enabled FROM data_gap_rules`)).rows[0];
    expect(rows.domains).toBe(10);
    expect(rows.types).toBe(7);
    expect(rows.enabled).toBeGreaterThanOrEqual(40);
  });

  it('scans, deduplicates findings and auto-resolves a fixed gap', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const region = (await db.query(`SELECT id FROM regions ORDER BY id LIMIT 1`)).rows[0]?.id as number;
    const site = (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, overall_status, is_active, updated_at)
       SELECT 'DG-TEST-1', 'Data gaps test site', $1, id, 'in_progress', true, now() FROM workflow_definitions LIMIT 1
       RETURNING id`, [region])).rows[0]?.id as string;
    expect(site).toBeTruthy();
    const scan = (await db.query(
      `SELECT data_gap_scan_run('manual', $1::jsonb, $2::uuid) AS j`,
      [JSON.stringify({ domains: ['sites'], entity_id: site }), adminId])).rows[0].j;
    expect(scan.status).toBe('done');
    expect(scan.opened).toBeGreaterThan(0);
    const again = (await db.query(
      `SELECT data_gap_scan_run('manual', $1::jsonb, $2::uuid) AS j`,
      [JSON.stringify({ domains: ['sites'], entity_id: site }), adminId])).rows[0].j;
    expect(again.opened).toBe(0);
    const findings = (await db.query(
      `SELECT status, deep_link FROM data_gap_findings WHERE entity_type = 'site' AND entity_id = $1`, [site])).rows;
    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0].deep_link).toContain(site);
    await db.query(
      `UPDATE sites SET delivery_scenario = 'new_build', latitude = 32.9, longitude = 13.1, address = 'Tripoli',
              site_type = 'macro', sub_region = 'central', name_ar = 'موقع اختبار',
              cluster_id = (SELECT id FROM clusters LIMIT 1), project_id = (SELECT id FROM projects LIMIT 1), is_active = false
        WHERE id = $1`, [site]);
    const fixed = (await db.query(
      `SELECT data_gap_scan_run('rescan', $1::jsonb, $2::uuid) AS j`,
      [JSON.stringify({ domains: ['sites'], entity_id: site }), adminId])).rows[0].j;
    expect(fixed.resolved).toBeGreaterThan(0);
    const open = (await db.query(
      `SELECT count(*)::int AS n FROM data_gap_findings
        WHERE entity_type = 'site' AND entity_id = $1 AND status IN ('open','acknowledged','snoozed')`, [site])).rows[0].n;
    expect(open).toBe(0);
    const audit = (await db.query(
      `SELECT count(*)::int AS n FROM audit_log WHERE action IN ('data_gap_opened','data_gap_resolved','data_gap_scan')`)).rows[0].n;
    expect(audit).toBeGreaterThan(0);
    await db.query('ROLLBACK');
  });

  it('runs the lifecycle with version, reason and waiver ceiling', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const rule = (await db.query(`SELECT id FROM data_gap_rules WHERE code = 'sites-required'`)).rows[0].id as string;
    const finding = (await db.query(
      `INSERT INTO data_gap_findings (rule_id, dedup_key, domain, rule_type, field_code, entity_type, entity_id, severity, status, assignee_id, due_at)
       VALUES ($1, 'test:lifecycle', 'sites', 'required_missing', 'latitude', 'site', 'test-site', 'high', 'open', $2, now() + interval '1 day')
       RETURNING id, version`, [rule, adminId])).rows[0];
    const act = (action: string, body: unknown, version: number) => db.query(
      `SELECT data_gap_finding_act($1::uuid, $2, $3::jsonb, 'lifecycle test', $4::int) AS j`,
      [finding.id, action, JSON.stringify(body), version]);
    const ack = (await act('acknowledge', {}, finding.version)).rows[0].j;
    expect(ack.status).toBe('acknowledged');
    const snoozed = (await act('snooze', { until: new Date(Date.now() + 86400000).toISOString() }, ack.version)).rows[0].j;
    expect(snoozed.status).toBe('snoozed');
    await db.query('SAVEPOINT a');
    await expect(act('waive', { until: new Date(Date.now() + 400 * 86400000).toISOString() }, snoozed.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    const waived = (await act('waive', { until: new Date(Date.now() + 7 * 86400000).toISOString() }, snoozed.version)).rows[0].j;
    expect(waived.status).toBe('waived');
    const reopened = (await act('reopen', {}, waived.version)).rows[0].j;
    expect(reopened.status).toBe('open');
    const resolved = (await act('resolve', {}, reopened.version)).rows[0].j;
    expect(resolved.status).toBe('resolved');
    const events = (await db.query(
      `SELECT count(*)::int AS n FROM data_gap_finding_events WHERE finding_id = $1`, [finding.id])).rows[0].n;
    expect(events).toBe(5);
    await db.query('ROLLBACK');
  });

  it('saves complete settings with If-Match and refuses unknown domains', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT data_gaps_state() AS j')).rows[0].j;
    expect(st.domains).toHaveLength(10);
    expect(st.rule_types).toHaveLength(7);
    const body = { ...st, scan_interval_hours: 12 };
    delete body.updated_at; delete body.updated_by; delete body.version; delete body.can_edit;
    delete body.domains_catalogue; delete body.rule_types_catalogue;
    const saved = (await db.query('SELECT admin_set_data_gaps($1::jsonb, $2, $3::int) AS j',
      [JSON.stringify(body), 'scan twice a day', st.version])).rows[0].j;
    expect(saved.scan_interval_hours).toBe(12);
    await db.query('SAVEPOINT a');
    await expect(db.query('SELECT admin_set_data_gaps($1::jsonb, $2, $3::int) AS j',
      [JSON.stringify({ ...body, domains: ['nope'] }), 'bad domain', saved.version])).rejects.toThrow();
    await db.query('ROLLBACK');
  });

  it('queues an asynchronous scan on the one outbox and consumes it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const req = (await db.query(
      `SELECT data_gap_scan_request('manual', '{"domains":["users"]}'::jsonb, 'async scan test') AS j`)).rows[0].j;
    expect(req.status).toBe('queued');
    const outbox = (await db.query(
      `SELECT count(*)::int AS n FROM automation_event_outbox
        WHERE event = 'data_gaps.scan_requested' AND subject ->> 'scan_id' = $1`, [req.scan_id])).rows[0].n;
    expect(outbox).toBe(1);
    const consumed = (await db.query('SELECT data_gap_consume_events(10) AS j')).rows[0].j;
    expect(consumed.done).toBeGreaterThanOrEqual(1);
    const scan = (await db.query('SELECT status FROM data_gap_scans WHERE id = $1', [req.scan_id])).rows[0];
    expect(scan.status).toBe('done');
    await db.query('ROLLBACK');
  });

  it('serves settings, findings, summary and rules over the API with no page cap', async () => {
    const settings = await admin.api.call('get', '/settings/data-gaps');
    expect(settings.status).toBe(200);
    expect(settings.body.domains).toHaveLength(10);
    const findings = await admin.api.call('get', '/settings/data-gaps/findings?limit=100001');
    expect(findings.status).toBe(200);
    expect(findings.body.limit).toBe(100001);
    const summary = await admin.api.call('get', '/dashboard/data-gaps');
    expect(summary.status).toBe(200);
    expect(summary.body).toHaveProperty('by_status');
    const rules = await admin.api.call('get', '/settings/data-gaps/rules');
    expect(rules.status).toBe(200);
    expect(rules.body.items.length).toBeGreaterThanOrEqual(40);
  });

  it('an empty domain selection scans nothing, never every domain', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const scan = (await db.query(
      `SELECT data_gap_scan_run('manual', '{"domains":[]}'::jsonb, $1::uuid) AS j`, [adminId])).rows[0].j;
    expect(scan.status).toBe('done');
    expect(scan.seen).toBe(0);
    expect(scan.domains).toEqual([]);
    await db.query('ROLLBACK');
  });

  it('escapes CSV cells against formula injection', () => {
    expect(csvCell('=1+1')).toBe('"\'=1+1"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvRow({ id: 'x', domain: 'sites' })).toContain('"x"');
  });
});
