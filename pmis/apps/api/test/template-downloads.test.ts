import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { downloadTemplate } from './tpl-helpers';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 9554 (P3, notify holders): every template download is recorded in template_downloads (the door template_download_mark marks the
 * caller's own download), and when tpl_sync issues a newer version each holder of an older version hears once per version
 * (kind template_changed, dedupe 'title' against the scheduled template_change_notify).
 */
let app: NestExpressApplication;
let db: PgClient;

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

const version = async (): Promise<number> => (await q<{ v: number }>(db, `SELECT current_version AS v FROM template_definitions WHERE template_id = 'TPL-MEETINGS'`))[0]!.v;

describe('template download registry and holder notice (9554)', () => {
  it('records the download and notifies the holder when a newer version is issued, once per version', async () => {
    const admin = await plainAdmin(app, db);
    const v0 = await version();
    const dl = await downloadTemplate(admin.api, 'TPL-MEETINGS');
    expect(dl.status).toBe(200);
    const row = (await q<{ version: number; notified_version: number | null }>(db,
      `SELECT version, notified_version FROM template_downloads WHERE template_id = 'TPL-MEETINGS' AND user_id = $1`, [admin.user.id]))[0];
    expect(row).toMatchObject({ version: v0, notified_version: null });

    const code = `dl_probe_${Date.now()}`;
    await db.query(`INSERT INTO register_fields (register_key, code, label_en, field_type, required, derived, sort_order) VALUES ('meetings', $1, 'Download probe', 'text', false, false, 991)`, [code]);
    try {
      expect(await version()).toBe(v0 + 1);
      const notices = await q<{ kind: string; title: string; body: string; link: string }>(db,
        `SELECT kind, title, body, link FROM notifications WHERE user_id = $1 AND kind = 'template_changed' AND title LIKE 'Template TPL-MEETINGS is now v%'`, [admin.user.id]);
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ title: `Template TPL-MEETINGS is now v${v0 + 1}`, link: '/templates' });
      expect(notices[0]!.body).toContain(`v${v0}`);
      const marked = (await q<{ notified_version: number | null }>(db,
        `SELECT notified_version FROM template_downloads WHERE template_id = 'TPL-MEETINGS' AND user_id = $1`, [admin.user.id]))[0];
      expect(marked!.notified_version).toBe(v0 + 1);

      // a second issue without a new download does not repeat the notice for the same version
      await db.query(`SELECT tpl_sync('TPL-MEETINGS', '9554 test re-sync')`);
      const again = await q<{ kind: string }>(db,
        `SELECT kind FROM notifications WHERE user_id = $1 AND kind = 'template_changed' AND title = $2`, [admin.user.id, `Template TPL-MEETINGS is now v${v0 + 1}`]);
      expect(again).toHaveLength(1);

      // a fresh download moves the recorded version
      const dl2 = await downloadTemplate(admin.api, 'TPL-MEETINGS');
      expect(dl2.status).toBe(200);
      const row2 = (await q<{ version: number }>(db,
        `SELECT version FROM template_downloads WHERE template_id = 'TPL-MEETINGS' AND user_id = $1`, [admin.user.id]))[0];
      expect(row2!.version).toBe(v0 + 1);
    } finally {
      await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'template_changed' AND title LIKE 'Template TPL-MEETINGS is now v%'`, [admin.user.id]);
      await db.query(`DELETE FROM template_downloads WHERE template_id = 'TPL-MEETINGS' AND user_id = $1`, [admin.user.id]);
      await db.query(`DELETE FROM register_fields WHERE register_key = 'meetings' AND code = $1`, [code]);
    }
  });
});
