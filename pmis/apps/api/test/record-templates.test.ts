import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, plainAdmin } from './wf-helpers';

/** Migration 0741, contract 0.15.621: personal record templates.
 * Migration 10031 (M5-3): per-user field defaults E11 and per-project defaults for PMO registers. */
const TAG = randomBytes(3).toString('hex');
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('personal record templates', () => {
  it('save, list per register, unique name, hide; another person sees nothing', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const body = { register_key: 'procurement', name: `Weekly ${TAG}`, record_type: 'pr', data: { remark: 'Spare parts', qty: 4, urgent: true } };
    const made = await ann.api.call('post', '/record-templates', body);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ register_key: 'procurement', name: `Weekly ${TAG}`, record_type: 'pr', data: { remark: 'Spare parts', qty: 4, urgent: true } });
    expect((await ann.api.call('post', '/record-templates', { ...body, name: `weekly ${TAG}` })).status).toBe(409);
    expect((await ann.api.call('post', '/record-templates', { ...body, name: '' })).status).toBe(422);
    expect((await ann.api.call('post', '/record-templates', { ...body, data: { x: { nested: 1 } } })).status).toBe(422);
    expect((await ann.api.call('get', '/record-templates?register_key=procurement')).body.items.map((t: { id: string }) => t.id)).toEqual([made.body.id]);
    expect((await ann.api.call('get', '/record-templates?register_key=gecol')).body.items).toEqual([]);
    expect((await ben.api.call('get', '/record-templates?register_key=procurement')).body.items).toEqual([]);
    expect((await ben.api.call('post', `/record-templates/${made.body.id}/archive`)).status).toBe(404);
    expect((await ann.api.call('post', `/record-templates/${made.body.id}/archive`)).body).toMatchObject({ id: made.body.id });
    expect((await ann.api.call('get', '/record-templates?register_key=procurement')).body.items).toEqual([]);
    const row = await db.query('SELECT is_active FROM user_record_templates WHERE id = $1', [made.body.id]);
    expect(row.rows[0]).toEqual({ is_active: false });
    expect((await ann.api.call('get', '/record-templates')).status).toBe(422);
  });
});

describe('per-user field defaults (10031)', () => {
  it('one active default per person and register; switching moves it and audits every switch; hiding revokes it; another person gets 404', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const a = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Default A ${TAG}`, data: { remark: 'a' } });
    const b = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Default B ${TAG}`, data: { remark: 'b' } });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect((await ben.api.call('post', `/record-templates/${a.body.id}/default`)).status).toBe(404);
    const d1 = await ann.api.call('post', `/record-templates/${a.body.id}/default`);
    expect(d1.status).toBe(200);
    expect(d1.body).toMatchObject({ id: a.body.id, is_default: true });
    const d2 = await ann.api.call('post', `/record-templates/${b.body.id}/default`);
    expect(d2.status).toBe(200);
    const list = (await ann.api.call('get', '/record-templates?register_key=procurement')).body.items as { id: string; is_default?: boolean }[];
    expect(list.find((t) => t.id === a.body.id)?.is_default).toBe(false);
    expect(list.find((t) => t.id === b.body.id)?.is_default).toBe(true);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'field_default_set' AND entity_id IN ($1, $2)`, [a.body.id, b.body.id]);
    expect(audit.rows[0].n).toBe(2);
    expect((await ann.api.call('post', `/record-templates/${b.body.id}/archive`)).status).toBe(200);
    const row = await db.query('SELECT is_active, is_default FROM user_record_templates WHERE id = $1', [b.body.id]);
    expect(row.rows[0]).toEqual({ is_active: false, is_default: false });
    const cleared = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'field_default_cleared' AND entity_id = $1`, [b.body.id]);
    expect(cleared.rows[0].n).toBe(1);
    expect((await ann.api.call('post', '/record-templates/clear-default', { register_key: 'procurement' })).status).toBe(200);
  });
});

describe('project-level field defaults (10031)', () => {
  it('set, read and clear by a System Admin; a plain user is refused; the values are a snapshot', async () => {
    const admin = await plainAdmin(app, db, true);
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const body = { register_key: 'procurement', record_type: 'pr', data: { remark: 'Project standard', qty: 1 }, reason: 'Project default for procurement' };
    expect((await ann.api.call('post', '/record-templates/project-default', body)).status).toBe(403);
    const set = await admin.api.call('post', '/record-templates/project-default', body);
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ register_key: 'procurement', record_type: 'pr', data: { remark: 'Project standard', qty: 1 } });
    const got = await ann.api.call('get', '/record-templates/project-default?register_key=procurement');
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({ register_key: 'procurement', data: { remark: 'Project standard', qty: 1 } });
    const cleared = await admin.api.call('post', '/record-templates/project-default/clear', { register_key: 'procurement', reason: 'No longer the project standard' });
    expect(cleared.status).toBe(200);
    const gone = await ann.api.call('get', '/record-templates/project-default?register_key=procurement');
    expect(gone.body).toBeNull();
  });
});

describe('field defaults per record type and portfolio inheritance (10501)', () => {
  it('a default per record type coexists with the register-wide default; the chain resolves most specific first; clearing one scope leaves the other', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const wide = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Wide ${TAG}`, data: { remark: 'wide' } });
    const typed = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Typed ${TAG}`, record_type: 'pr', data: { remark: 'typed' } });
    expect(wide.status).toBe(201);
    expect(typed.status).toBe(201);
    // No scope in the body: the typed template defaults its own type, the untyped one the register.
    expect((await ann.api.call('post', `/record-templates/${typed.body.id}/default`)).body).toMatchObject({ is_default: true, default_record_type: 'pr' });
    expect((await ann.api.call('post', `/record-templates/${wide.body.id}/default`, { record_type: null })).body).toMatchObject({ is_default: true, default_record_type: null });
    const list = (await ann.api.call('get', '/record-templates?register_key=procurement')).body.items as { id: string; is_default?: boolean; default_record_type?: string | null }[];
    expect(list.find((t) => t.id === typed.body.id)).toMatchObject({ is_default: true, default_record_type: 'pr' });
    expect(list.find((t) => t.id === wide.body.id)).toMatchObject({ is_default: true, default_record_type: null });
    const resolved = await ann.api.call('get', '/record-templates/resolved-default?register_key=procurement&record_type=pr');
    expect(resolved.status).toBe(200);
    expect(resolved.body.precedence).toEqual(['explicit_template', 'user_type', 'user_register', 'project', 'portfolio']);
    expect(resolved.body.chain.map((e: { source: string }) => e.source)).toEqual(['user_type', 'user_register']);
    expect(resolved.body.resolved).toMatchObject({ source: 'user_type', template_id: typed.body.id, data: { remark: 'typed' } });
    const otherType = await ann.api.call('get', '/record-templates/resolved-default?register_key=procurement&record_type=po');
    expect(otherType.body.resolved).toMatchObject({ source: 'user_register', template_id: wide.body.id });
    // Clearing the type scope leaves the register-wide default standing.
    expect((await ann.api.call('post', '/record-templates/clear-default', { register_key: 'procurement', record_type: 'pr' })).body).toMatchObject({ record_type: 'pr', template_id: typed.body.id });
    const after = await ann.api.call('get', '/record-templates/resolved-default?register_key=procurement&record_type=pr');
    expect(after.body.resolved).toMatchObject({ source: 'user_register', template_id: wide.body.id });
    await ann.api.call('post', '/record-templates/clear-default', { register_key: 'procurement' });
  });

  it('archiving a default suggests an alternative (same type first, then most used); no alternative is explicit; accepting is audited', async () => {
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const main = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Main ${TAG}`, record_type: 'pr', data: { remark: 'main' } });
    const sameType = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Same ${TAG}`, record_type: 'pr', data: { remark: 'same' } });
    const otherType = await ann.api.call('post', '/record-templates', { register_key: 'procurement', name: `Other ${TAG}`, record_type: 'po', data: { remark: 'other' } });
    await ann.api.call('post', `/record-templates/${main.body.id}/default`);
    // The other-type template is used more, but the same type still wins the suggestion.
    const applied = await ann.api.call('post', '/record-templates/applied', { register_key: 'procurement', record_type: 'po', source: 'explicit_template', template_id: otherType.body.id });
    expect(applied.body).toMatchObject({ source: 'explicit_template', use_count: 1 });
    const archived = await ann.api.call('post', `/record-templates/${main.body.id}/archive`);
    expect(archived.body).toMatchObject({ was_default: true, default_record_type: 'pr', no_alternative: false });
    expect(archived.body.suggested_alternative).toMatchObject({ id: sameType.body.id });
    const appliedAudit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'field_default_applied' AND entity_id = $1`, [otherType.body.id]);
    expect(appliedAudit.rows[0].n).toBe(1);
    // Accepting the suggestion is the normal set-default door, audited with the scope.
    expect((await ann.api.call('post', `/record-templates/${sameType.body.id}/default`, { record_type: 'pr' })).body).toMatchObject({ is_default: true, default_record_type: 'pr' });
    const setAudit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'field_default_set' AND entity_id = $1 AND after ->> 'record_type' = 'pr'`, [sameType.body.id]);
    expect(setAudit.rows[0].n).toBe(1);
    await ann.api.call('post', '/record-templates/clear-default', { register_key: 'procurement', record_type: 'pr' });
    // A lone default answers no_alternative instead of silence.
    const ben = await actor(app, db, { grants: [['sites', 'view']] });
    const lone = await ben.api.call('post', '/record-templates', { register_key: 'procurement', name: `Lone ${TAG}`, data: { remark: 'lone' } });
    await ben.api.call('post', `/record-templates/${lone.body.id}/default`);
    const loneArchived = await ben.api.call('post', `/record-templates/${lone.body.id}/archive`);
    expect(loneArchived.body).toMatchObject({ was_default: true, suggested_alternative: null, no_alternative: true });
  });

  it('portfolio defaults are inherited below the project default; only an admin sets them; every change is audited', async () => {
    const admin = await plainAdmin(app, db, true);
    const ann = await actor(app, db, { grants: [['sites', 'view']] });
    const body = { register_key: 'procurement', record_type: 'pr', data: { remark: 'Portfolio standard' }, reason: 'Portfolio default for procurement' };
    expect((await ann.api.call('post', '/record-templates/portfolio-default', body)).status).toBe(403);
    const set = await admin.api.call('post', '/record-templates/portfolio-default', body);
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ register_key: 'procurement', record_type: 'pr', scope: 'record_type', inherited: true, data: { remark: 'Portfolio standard' } });
    const got = await ann.api.call('get', '/record-templates/portfolio-default?register_key=procurement&record_type=pr');
    expect(got.body).toMatchObject({ scope: 'record_type', inherited: true });
    expect((await ann.api.call('get', '/record-templates/portfolio-defaults?register_key=procurement')).body.items).toHaveLength(1);
    // Inherited: with no user or project default, the portfolio level resolves.
    const inherited = await ann.api.call('get', '/record-templates/resolved-default?register_key=procurement&record_type=pr');
    expect(inherited.body.resolved).toMatchObject({ source: 'portfolio', inherited: true, data: { remark: 'Portfolio standard' } });
    // A project default overrides the inherited one; clearing it restores the inherited fill.
    await admin.api.call('post', '/record-templates/project-default', { register_key: 'procurement', record_type: 'pr', data: { remark: 'Project standard' }, reason: 'Project default for procurement' });
    const overridden = await ann.api.call('get', '/record-templates/resolved-default?register_key=procurement&record_type=pr');
    expect(overridden.body.chain.map((e: { source: string }) => e.source)).toEqual(['project', 'portfolio']);
    await admin.api.call('post', '/record-templates/project-default/clear', { register_key: 'procurement', reason: 'Restore the inherited default' });
    const restored = await ann.api.call('get', '/record-templates/resolved-default?register_key=procurement&record_type=pr');
    expect(restored.body.resolved).toMatchObject({ source: 'portfolio' });
    const cleared = await admin.api.call('post', '/record-templates/portfolio-default/clear', { register_key: 'procurement', record_type: 'pr', reason: 'No longer the portfolio standard' });
    expect(cleared.status).toBe(200);
    expect((await ann.api.call('get', '/record-templates/portfolio-default?register_key=procurement&record_type=pr')).body).toBeNull();
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action IN ('portfolio_record_default_set', 'portfolio_record_default_cleared') AND entity_id = 'procurement:pr'`);
    expect(audit.rows[0].n).toBe(2);
  });
});
