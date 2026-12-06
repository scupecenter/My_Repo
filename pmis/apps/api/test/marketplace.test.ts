import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, delegate, startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * FT-32 (contract 0.15.5071, spec docs/specs/ft32-app-marketplace.md): the App Marketplace, slices 1 and 6. GET /settings/marketplace merges the four sources
 * (built-in modules, custom registers, interface features, module switches) into one read-only catalogue; it stores nothing itself. The read needs View
 * on admin.settings; each card carries can_edit for the caller. The suite runs in its own database (TEST_DATABASE_URL_SSA): it creates one custom register.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;        // a System Admin with step-up (the custom-register create needs it)
let plain: Actor;        // a user with the Sites module only
let delegateEdit: Actor; // a delegate of admin.settings edit for all regions
let delegateView: Actor; // a delegate of admin.settings view for all regions
let delegateReg: Actor;  // a delegate of admin.settings edit for one region only

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_SSA as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SSA });
  await db.connect();
  admin = await plainAdmin(app, db, true);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateEdit = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateEdit.user.id, [['admin.settings', 'edit']]);
  delegateView = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateView.user.id, [['admin.settings', 'view']]);
  delegateReg = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateReg.user.id, [['admin.settings', 'edit']], [5]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const read = (who: Actor) => who.api.call('get', '/settings/marketplace');
const KINDS = ['module', 'custom_register', 'ui_feature', 'module_switch'];

describe('GET /settings/marketplace (FT-32, slice 1)', () => {
  it('needs View on admin.settings: a plain user and a region-limited delegate get 403, nobody signed in gets 401', async () => {
    expect((await read(plain)).status).toBe(403);
    expect((await read(delegateReg)).status).toBe(403);
    expect((await new Api(app).raw('get', '/settings/marketplace')).status).toBe(401);
    expect((await read(admin)).status).toBe(200);
    expect((await read(delegateEdit)).status).toBe(200);
    expect((await read(delegateView)).status).toBe(200);
  });

  it('merges the four sources: every card has the closed shape and the counts match the cards', async () => {
    const r = await read(admin);
    expect(r.status).toBe(200);
    const cards = r.body.cards as Record<string, unknown>[];
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards) {
      expect(Object.keys(c).sort()).toEqual(['actions', 'audience_ar', 'audience_en', 'can_edit', 'compat_ar', 'compat_en', 'gated', 'key', 'kind', 'last_change', 'name_ar', 'name_en', 'owner_right', 'settings_link', 'state', 'summary_ar', 'summary_en', 'switchable', 'version']);
      expect(KINDS).toContain(c.kind);
      expect(['on', 'off', 'restricted']).toContain(c.state);
      expect(typeof c.name_en).toBe('string');
      expect(typeof c.can_edit).toBe('boolean');
      expect(typeof c.gated).toBe('boolean');
      expect(typeof c.switchable).toBe('boolean');
    }
    expect(r.body.counts.total).toBe(cards.length);
    expect(r.body.counts.on + r.body.counts.off + r.body.counts.restricted).toBe(cards.length);

    // Built-in modules: live but grants limit who may use them (restricted), no switch; the card is information (can_edit false), the grants are the door.
    const warehouse = cards.find((c) => c.key === 'module:warehouse')!;
    expect(warehouse).toMatchObject({ kind: 'module', state: 'restricted', gated: true, switchable: false, can_edit: false, owner_right: null, settings_link: '/admin/roles', name_ar: 'المخزن', version: null, last_change: null });
    expect(warehouse.actions).toContain('view');
    expect(warehouse.audience_en).toContain('grant');
    expect(typeof warehouse.audience_ar).toBe('string');
    expect(typeof warehouse.compat_en).toBe('string');

    // Interface features from the ui.features seed: on, switchable, the Interface screen owns them.
    for (const key of ['ui:avatars', 'ui:new_badge']) {
      expect(cards.find((c) => c.key === key)).toMatchObject({ kind: 'ui_feature', state: 'on', gated: false, switchable: true, can_edit: true, settings_link: '/admin/settings/screens/interface' });
    }

    // Module switches, all off by default; each card's edit right is the right its owning route checks (the OCR switch is System Admin only).
    for (const [key, link, right, edit] of [['switch:weather', '/admin/settings/screens/weather', 'admin.settings:edit', true], ['switch:ocr', '/admin/settings/documents/search', 'system_admin', true], ['switch:outbound', '/admin/settings/alerts/outbound', 'admin.settings:edit', true]] as const) {
      expect(cards.find((c) => c.key === key)).toMatchObject({ kind: 'module_switch', state: 'off', gated: false, switchable: true, can_edit: edit, owner_right: right, settings_link: link });
    }
  });

  it('a view-only delegate reads every card read only; an admin.settings edit delegate may change only what that right owns', async () => {
    const ro = await read(delegateView);
    expect(ro.status).toBe(200);
    expect((ro.body.cards as { can_edit: boolean }[]).every((c) => c.can_edit === false)).toBe(true);
    const rw = await read(delegateEdit);
    const cards = rw.body.cards as { key: string; switchable: boolean; can_edit: boolean }[];
    const byKey = new Map(cards.map((c) => [c.key, c.can_edit]));
    // the right the owning route checks: admin.settings edit owns the ui features and the weather/outbound switches...
    for (const key of ['ui:avatars', 'ui:new_badge', 'switch:weather', 'switch:outbound']) expect(byKey.get(key)).toBe(true);
    // ...but not the custom registers (fields edit) or the OCR switch (System Admin only)
    expect(byKey.get('switch:ocr')).toBe(false);
    for (const c of cards.filter((x) => x.key.startsWith('register:'))) expect(c.can_edit).toBe(false);
  });

  it('a custom register appears with its Arabic name, off until enabled, owned by the Custom registers screen', async () => {
    const c = await admin.api.call('post', '/custom-registers', { name_en: 'Marketplace Probe', name_ar: 'سجل السوق', site_scoped: false, reason: 'Marketplace test' });
    expect(c.status).toBe(201);
    const r = await read(admin);
    const card = (r.body.cards as Record<string, unknown>[]).find((x) => x.kind === 'custom_register' && x.name_en === 'Marketplace Probe')!;
    expect(card).toMatchObject({ kind: 'custom_register', name_ar: 'سجل السوق', state: 'off', gated: true, switchable: true, can_edit: true, owner_right: 'fields:edit', settings_link: '/admin/settings/registers/custom', version: 1 });
    // the last change through the owning route, from the audit log
    expect(card.last_change).toMatchObject({ action: 'register_create' });
    expect(typeof (card.last_change as { by: string }).by).toBe('string');
    expect(typeof card.audience_ar).toBe('string');
    expect(card.summary_ar).toBe('سجل مخصص.');
  });
});
