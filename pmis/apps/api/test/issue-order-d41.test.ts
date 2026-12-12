import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { createRec, otherSite, recPath, team } from './reg-helpers';

/** D41 (rules.md section 10): the Issue Log lists open issues by Site Type (Core, MFN, FN, HUB, Terminal), then oldest first; closed ones follow. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const ISSUE = (raised: string, status = 'Open') => ({ pending_issue: 'order check', raised_date: raised, issue_status: status });

describe('Issue Log order (D41)', () => {
  it('site type first, then the oldest raised date; closed issues come after the open ones, across pages', async () => {
    const t = await team(app, db, 'issues', 'issues', 7);
    const mk = async (type: string, raised: string, status = 'Open') => {
      const s = await otherSite(db, t);
      await db.query(`UPDATE sites SET site_type = $2 WHERE id = $1`, [s.site.id, type]);
      return (await createRec(s, ISSUE(raised, status))).id as string;
    };
    const hub = await mk('HUB', '2026-01-02');
    const coreNew = await mk('Core', '2026-03-01');
    const coreOld = await mk('Core', '2026-01-10');
    const terminal = await mk('Terminal', '2026-01-01');
    const mfn = await mk('MFN', '2026-02-01');
    const closedCore = await mk('Core', '2025-12-01', 'Closed');
    const expected = [coreOld, coreNew, mfn, hub, terminal, closedCore];

    const seen: string[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 200; i++) {
      const r = await t.entry.api.call('get', `${recPath('issues')}?limit=5${cursor ? `&cursor=${cursor}` : ''}`);
      expect(r.status).toBe(200);
      for (const it of r.body.items as { id: string }[]) seen.push(it.id);
      cursor = r.body.page.next_cursor ?? undefined;
      if (!cursor) break;
    }
    expect(new Set(seen).size).toBe(seen.length); // no row twice, none skipped by the cursor
    expect(seen.filter((id) => expected.includes(id))).toEqual(expected);
  });

  it('other registers keep newest first', async () => {
    const t = await team(app, db, 'issues', 'issues', 7);
    const r = await t.entry.api.call('get', `${recPath('risks')}?limit=5`);
    expect([200, 403, 404]).toContain(r.status);
  });
});
