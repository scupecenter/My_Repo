import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin, type Actor } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/** LNK-2 (migration 3954): name records in a comment. Region 4. Off by default; unreadable targets are dropped silently. */
const REGION = 4;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await putUiFeatures(admin, { sections: { comment_refs: { enabled: false } }, reason: 'Back to the default' });
  await db.end();
  await app.close();
});

const refsOf = async (commentId: string) => (await db.query('SELECT kind, entity_id::text AS entity_id FROM comment_record_refs WHERE comment_id = $1 ORDER BY kind', [commentId])).rows;

describe('names records in a comment', () => {
  it('is refused while off (tokens stay plain text); then stores the readable targets, shows them to readers and notifies followers once', async () => {
    const site = await makeSite(db, REGION);
    const far = await makeSite(db, 2);
    const task = await makeTask(db, site, 'A1', 'open');
    const path = `/tasks/${task}/comments`;

    const plainText = await admin.api.call('post', path, { body: `See #site:${site.code} please` });
    expect(plainText.status).toBe(201);
    expect(await refsOf(plainText.body.id)).toEqual([]);
    expect((await admin.api.call('post', path, { body: 'Explicit', mention_refs: [{ kind: 'site', id: site.id }] })).status).toBe(422);

    expect((await putUiFeatures(admin, { sections: { comment_refs: { enabled: true } }, reason: 'Turn on records in comments' })).status).toBe(200);
    const follower = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await follower.api.call('put', `/sites/${site.id}/follow`)).status).toBe(200);

    const c = await admin.api.call('post', path, { body: `See #site:${site.code} and #site:NOSUCHCODE`, mention_refs: [{ kind: 'task', id: task }, { kind: 'site', id: far.id }] });
    expect(c.status).toBe(201);
    expect(c.body.refs.map((r: { kind: string }) => r.kind).sort()).toEqual(['site', 'site', 'task'].sort());
    const kinds = await refsOf(c.body.id);
    expect(kinds.length).toBe(3);
    const note = await db.query(`SELECT count(*)::int AS c FROM notifications WHERE user_id = $1 AND kind = 'record_referenced'`, [follower.user.id]);
    expect(note.rows[0].c).toBe(1);

    const thread = await admin.api.call('get', path);
    expect(thread.status).toBe(200);
    expect(thread.body.items.some((x: { refs?: unknown[] }) => (x.refs ?? []).length === 3)).toBe(true);
  });
});
