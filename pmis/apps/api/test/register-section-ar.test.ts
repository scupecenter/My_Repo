import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * Behaviour of the API side of #459 (0422_section_ar, 0.15.156): GET /registers exposes the Arabic name of a field's section
 * (register_sections.name_ar) as the optional field section_ar, and a section without an Arabic name carries no section_ar key
 * (the web falls back to the English name). The register suites share the advisory lock 770101.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 4;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => {
  await db.end();
  await app.close();
});

type Field = { code: string; section?: string; section_ar?: string };
type RegisterItem = { register_key: string; fields: Field[] };

describe('the Arabic section names of GET /registers (0.15.156)', () => {
  it('returns section_ar from register_sections.name_ar and omits it when the section has no Arabic name', async () => {
    const viewer = await actor(app, db, { level: 'view', grants: G('gecol', 'view'), regions: [R], modules: null });

    // one seeded section carries the marker name; another is left without an Arabic name
    const secs = await db.query<{ name_en: string }>(`SELECT name_en FROM register_sections WHERE register_key = 'gecol' ORDER BY sort_order LIMIT 2`);
    expect(secs.rows.length).toBe(2);
    const [withAr, withoutAr] = [secs.rows[0]!.name_en, secs.rows[1]!.name_en];
    const old1 = await db.query<{ name_ar: string | null }>(`SELECT name_ar FROM register_sections WHERE register_key = 'gecol' AND name_en = $1`, [withAr]);
    const old2 = await db.query<{ name_ar: string | null }>(`SELECT name_ar FROM register_sections WHERE register_key = 'gecol' AND name_en = $1`, [withoutAr]);
    try {
      await db.query(`UPDATE register_sections SET name_ar = 'قسم الاختبار 459' WHERE register_key = 'gecol' AND name_en = $1`, [withAr]);
      await db.query(`UPDATE register_sections SET name_ar = NULL WHERE register_key = 'gecol' AND name_en = $1`, [withoutAr]);

      const res = await viewer.api.call('get', '/registers');
      expect(res.status).toBe(200);
      const gecol = (res.body.items as RegisterItem[]).find((x) => x.register_key === 'gecol')!;
      const withArFields = gecol.fields.filter((f) => f.section === withAr);
      expect(withArFields.length).toBeGreaterThan(0);
      for (const f of withArFields) expect(f.section_ar).toBe('قسم الاختبار 459');
      const withoutArFields = gecol.fields.filter((f) => f.section === withoutAr);
      expect(withoutArFields.length).toBeGreaterThan(0);
      for (const f of withoutArFields) expect('section_ar' in f).toBe(false);
    } finally {
      await db.query(`UPDATE register_sections SET name_ar = $1 WHERE register_key = 'gecol' AND name_en = $2`, [old1.rows[0]?.name_ar ?? null, withAr]);
      await db.query(`UPDATE register_sections SET name_ar = $1 WHERE register_key = 'gecol' AND name_en = $2`, [old2.rows[0]?.name_ar ?? null, withoutAr]);
    }
  });
});
