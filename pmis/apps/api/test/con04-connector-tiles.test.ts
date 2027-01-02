import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONNECTOR_TEMPLATES, connectorTemplate, evaluateSmokeGate, templateMissing,
  visibleConnectorTemplates,
} from '../src/integrations/framework/connector-templates';
import { evaluateActivation, templateCatalogue } from '../src/integrations/framework/activation';

/** CON-04: no tile reports enabled/healthy with nothing connected. */
describe('CON-04 connector tiles', () => {
  it('one registry: every tile declares route, engine, test kind and ar/en labels', () => {
    for (const t of CONNECTOR_TEMPLATES) {
      expect(t.settings_route, t.key).toMatch(/^\//);
      expect(t.label_ar?.length ?? 0, t.key).toBeGreaterThan(1);
      expect(t.label_en?.length ?? 0, t.key).toBeGreaterThan(1);
      expect(['framework', 'settings_page', 'embedded_engine'], t.key).toContain(t.activation_mode);
      expect(['provider_probe', 'engine_health', 'settings_page'], t.key).toContain(t.test_kind);
    }
    // Activation catalogue is derived from the same table (no second list).
    const ids = templateCatalogue().map((t) => t.id);
    expect(ids).toContain('microsoft-teams');
    expect(ids).not.toContain('livekit');
  });

  it('tiles without a registered engine are hidden', () => {
    const visible = visibleConnectorTemplates().map((t) => t.key);
    expect(visible).not.toContain('livekit');
    expect(visible).not.toContain('calendar_sync');
    expect(connectorTemplate('livekit')!.engine).toBeNull();
  });

  it('SMTP, push, AI, KMS, SharePoint and SCIM only open their real page', () => {
    for (const key of ['smtp', 'push', 'ai_assistant', 'ai_providers', 'kms_hsm', 'sharepoint', 'scim']) {
      const t = connectorTemplate(key)!;
      expect(t.activation_mode, key).toBe('settings_page');
      expect(t.settings_route, key).toMatch(/^\/admin\/settings\//);
      const verdict = evaluateActivation({
        provider: t.provider, enabled: true, auth_type: t.auth_type,
        config: { template_key: key }, has_secret: true,
        last_test_status: 'ok', last_test_at: new Date().toISOString(),
      });
      expect(verdict.smoke.passed, key).toBe(false);
      expect(verdict.health.status, key).not.toBe('healthy');
    }
  });

  it('no tile passes Enable with an empty form', () => {
    for (const key of ['livekit', 'e2e', 'push', 'scim', 'connect', 'background_jobs']) {
      const t = connectorTemplate(key)!;
      expect(templateMissing(t, {}, []), key).not.toEqual([]);
    }
    for (const key of ['connect', 'e2e', 'background_jobs']) {
      const t = connectorTemplate(key)!;
      const verdict = evaluateActivation({
        provider: t.provider, enabled: true, auth_type: 'none',
        config: { template_key: key, hosting_mode: 'embedded' },
      });
      expect(verdict.smoke.passed, key).toBe(false);
      expect(verdict.health.status, key).not.toBe('healthy');
    }
  });

  it('every declared smoke check must run and pass', () => {
    const teams = connectorTemplate('teams')!;
    const partial = [{ name: 'settings_complete', ok: true, detail: 'ok' }];
    const gate = evaluateSmokeGate(teams, partial);
    expect(gate.ok).toBe(false);
    expect(gate.missing_checks).toContain('scope:ChannelMessage.Send');
    const full = teams.smoke_checks.map((name) => ({ name, ok: true, detail: 'ok' }));
    expect(evaluateSmokeGate(teams, full).ok).toBe(true);
  });

  it('engine health door is a definer door with no embedded ok shortcut', () => {
    const root = join(__dirname, '..', '..', '..');
    const migration = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202612311704_con04_connector_engine_health', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db', 'sql',
      '202612311704_con04_connector_engine_health.sql'), 'utf8');
    expect(mirror).toBe(migration);
    expect(migration).toContain('SECURITY DEFINER');
    expect(migration).toContain("calc_require_admin('admin.settings'");
    expect(migration).toContain('REVOKE ALL ON FUNCTION');
    const svc = readFileSync(join(__dirname, '..', 'src', 'integrations', 'framework',
      'integration-framework.service.ts'), 'utf8');
    expect(svc).toContain('connector_engine_health_json');
    expect(svc).not.toContain('Embedded connector is configured and ready');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await execDb.query('SET LOCAL ROLE sham_app');
  try {
    await expect(run()).rejects.toThrow(re);
  } finally {
    // Roll back first: resetting the role inside the aborted transaction
    // would mask the real refusal with 'current transaction is aborted'.
    await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    await execDb.query('RESET ROLE');
  }
}
describe('CON-04 execution proof as sham_app', () => {
  it('engine health door executes as sham_app; anon refused; unknown key not healthy', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      for (const key of ['connect', 'background_jobs', 'smtp', 'scim']) {
        const h = await asApp(async () => (await execDb.query(
          `SELECT public.connector_engine_health_json($1) AS j`, [key])).rows[0].j);
        expect(h.key).toBe(key);
        expect(typeof h.configured).toBe('boolean');
        expect(h.healthy).toBe(h.configured && h.enabled);
        expect(String(h.detail).length).toBeGreaterThan(0);
      }
      const unknown = await asApp(async () => (await execDb.query(
        `SELECT public.connector_engine_health_json('exec-unknown') AS j`)).rows[0].j);
      expect(unknown.healthy).toBe(false);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.connector_engine_health_json('connect')`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
