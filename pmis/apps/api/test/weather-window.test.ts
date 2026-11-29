import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/** Migration 0837, contract 0.15.837 (N-078): the weather and access window keys of the ui.features section map. Off by default; the manual mode
 *  is a note the office writes (nothing leaves the server); open_meteo asks the configured https forecast address for the site coordinates. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort();
const MAP = { enabled: false, tile_url: '', min_zoom: 0, max_zoom: 18, attribution: '', center_lat: 32.9, center_lon: 13.2, default_zoom: 6 };
const W_SEED = { weather_mode: 'off', weather_note_en: '', weather_note_ar: '', weather_url: 'https://api.open-meteo.com/v1/forecast', weather_days: 3 };
const W_ON = { weather_mode: 'open_meteo', weather_note_en: '', weather_note_ar: '', weather_url: 'https://api.open-meteo.com/v1/forecast', weather_days: 5 };
const W_MANUAL = { weather_mode: 'manual', weather_note_en: 'Heavy rain expected Thursday; the west access road floods.', weather_note_ar: 'أمطار غزيرة متوقعة الخميس؛ طريق الوصول الغربي يفيض.', weather_url: 'https://api.open-meteo.com/v1/forecast', weather_days: 3 };

describe('Weather and access window setting', () => {
  it('is off by default and readable by everyone signed in', async () => {
    const res = await plain.api.call('get', '/settings/ui-features');
    expect(res.status).toBe(200);
    expect(res.body.sections.map).toEqual({ ...MAP, ...W_SEED });
  });

  it('rejects an unknown source, a non-https address and out-of-range days; saves a valid window with an audit row', async () => {
    const cur = await admin.api.call('get', '/settings/ui-features');
    const tag = { 'If-Match': String(cur.headers.etag) };
    for (const patch of [
      { weather_mode: 'other' },
      { weather_mode: true },
      { weather_url: 'http://api.open-meteo.com/v1/forecast' },
      { weather_url: 'not a url' },
      { weather_days: 0 },
      { weather_days: 9 },
      { weather_days: 2.5 },
      { weather_note_en: 5 },
      { weather_note_en: 'x'.repeat(501) },
      { weather_note_ar: 'x'.repeat(501) },
    ]) {
      const bad = await admin.api.call('put', '/settings/ui-features', { sections: { map: { ...MAP, ...W_SEED, ...patch } }, reason: 'Bad window' }, tag);
      expect(bad.status).toBe(422);
      expect(codes(bad).every((c) => c.startsWith('/sections/map/weather'))).toBe(true);
    }
    const ok = await admin.api.call('put', '/settings/ui-features', { sections: { map: { ...MAP, ...W_ON } }, reason: 'Turn the weather window on' }, tag);
    expect(ok.status).toBe(200);
    expect(ok.body.sections.map).toEqual({ ...MAP, ...W_ON });
    const rows = await db.query("SELECT after FROM audit_log WHERE action = 'ui_features_update' ORDER BY id DESC LIMIT 1");
    expect(rows.rows[0]?.after?.map).toEqual({ ...MAP, ...W_ON });
    const manual = await admin.api.call('put', '/settings/ui-features', { sections: { map: { ...MAP, ...W_MANUAL } }, reason: 'Manual note instead' }, { 'If-Match': String(ok.headers.etag) });
    expect(manual.status).toBe(200);
    expect(manual.body.sections.map).toEqual({ ...MAP, ...W_MANUAL });
    const back = await admin.api.call('put', '/settings/ui-features', { sections: { map: { ...MAP, ...W_SEED } }, reason: 'Back to the default' }, { 'If-Match': String(manual.headers.etag) });
    expect(back.status).toBe(200);
  });
});
