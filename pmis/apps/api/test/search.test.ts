import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { matchRanges } from '../src/search/search-text';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Global search (plan F4, migration 0099, contract 0.15.19): Arabic-normalised matching, highlight offsets, the group visibility rules
 * (module and region, never a 403 for a group), and the Site ID list (found, not found, out of reach reported as not found).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let inRegion: Actor;
let nothing: Actor;
const R = 5;
const OTHER = 6;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  inRegion = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [R], modules: null });
  nothing = await actor(app, db, { level: 'view', grants: [], regions: [R], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('matchRanges (the highlight rule)', () => {
  it('finds the match across Arabic letter forms and returns raw offsets', () => {
    const title = 'SITE-1 - مَحطة الاختبار';
    const ranges = matchRanges(title, 'محطه الاختبار');
    expect(ranges).toHaveLength(1);
    const [s, e] = ranges[0]!;
    expect(title.slice(s, e)).toBe('مَحطة الاختبار');
  });

  it('ignores case and Latin diacritics, and maps Arabic-Indic digits', () => {
    const r = matchRanges('Café Site ٣٤', 'CAFE');
    expect(r).toEqual([[0, 4]]);
    expect(matchRanges('Site ٣٤', '34')).toEqual([[5, 7]]);
  });

  it('returns nothing for a term that is only tashkeel or an unmatched text', () => {
    expect(matchRanges('مدينة', 'ً')).toEqual([]);
    expect(matchRanges('Tripoli', 'benghazi')).toEqual([]);
  });
});

describe('GET /search', () => {
  it('finds a site by its Arabic name in another letter form, and highlights it in the title', async () => {
    const site = await makeSite(db, R, { prefix: 'SRA' });
    await db.query("UPDATE sites SET name_ar = 'محطة الاختبار الأولى' WHERE id = $1", [site.id]);
    const res = await admin.api.call('get', `/search?q=${encodeURIComponent('محطه الاختبار')}&types=sites`);
    expect(res.status).toBe(200);
    const group = res.body.groups[0];
    expect(group.type).toBe('sites');
    const hit = group.items.find((i: { id: string }) => i.id === site.id);
    expect(hit).toBeDefined();
    const [range] = hit.match_ranges;
    expect(hit.title.slice(range[0], range[1])).toBe('محطة الاختبار');
    expect(hit.href).toBe(`/sites/${site.id}`);
  });

  it('answers 200 with no groups for a caller who may read nothing', async () => {
    const res = await nothing.api.call('get', '/search?q=sra');
    expect(res.status).toBe(200);
    expect(res.body.groups).toEqual([]);
  });

  it('leaves out the people and contractors groups unless the caller holds their module', async () => {
    const res = await inRegion.api.call('get', '/search?q=site');
    const types = res.body.groups.map((g: { type: string }) => g.type);
    expect(types).toContain('sites');
    expect(types).not.toContain('people');
    expect(types).not.toContain('contractors');
    const asAdmin = await admin.api.call('get', '/search?q=site&types=people');
    expect(asAdmin.body.groups.map((g: { type: string }) => g.type)).toEqual(['people']);
  });

  it('refuses a query under two characters and an unknown group (422)', async () => {
    expect((await admin.api.call('get', '/search?q=a')).status).toBe(422);
    expect((await admin.api.call('get', '/search?q=ab&types=gold')).status).toBe(422);
  });

  it('does not show a site of a region the caller cannot read', async () => {
    const site = await makeSite(db, OTHER, { prefix: 'OUT' });
    const res = await inRegion.api.call('get', `/search?q=${site.code}&types=sites`);
    expect(res.body.groups[0]?.items ?? []).toHaveLength(0);
  });
});

describe('GET /search tasks and warehouse_items', () => {
  it('finds a task by its code inside the caller regions only, and opens it from the site page', async () => {
    const mine = await makeSite(db, R, { prefix: 'TSK' });
    const far = await makeSite(db, OTHER, { prefix: 'TSK' });
    const def = await db.query(
      "SELECT td.code FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 WHERE td.is_active ORDER BY td.code LIMIT 1");
    const code = def.rows[0].code as string;
    const taskId = await makeTask(db, mine, code);
    const farTask = await makeTask(db, far, code);
    const res = await inRegion.api.call('get', `/search?q=${encodeURIComponent(`${code}`)}&types=tasks&limit=10`);
    expect(res.status).toBe(200);
    const items = (res.body.groups[0]?.items ?? []) as { id: string; href: string; region_id: number }[];
    expect(items.every((i) => i.region_id === R)).toBe(true);
    expect(items.find((i) => i.id === farTask)).toBeUndefined();
    const bySite = await inRegion.api.call('get', `/search?q=${encodeURIComponent(mine.code)}&types=tasks&limit=10`);
    const hit = (bySite.body.groups[0]?.items as { id: string; href: string }[]).find((i) => i.id === taskId);
    expect(hit?.href).toBe(`/sites/${mine.id}?task=${taskId}`);
  });

  it('finds a QC snag by its description and a warehouse item by its type (group), and leaves snags out without the rights', async () => {
    const site = await makeSite(db, R, { prefix: 'SNG' });
    const word = `crackprobe${Date.now()}`;
    const type = (await db.query('SELECT id FROM snag_types WHERE is_active ORDER BY code LIMIT 1')).rows[0].id as string;
    const sg = await db.query(`INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by) VALUES ($1, $2, $3, 'TE', $4, $5) RETURNING id`, [site.id, R, type, `A ${word} on the mast`, admin.user.id]);
    const res = await admin.api.call('get', `/search?q=${word}&types=snags`);
    expect(res.status).toBe(200);
    const g = res.body.groups[0];
    expect(g.type).toBe('snags');
    const hit = (g.items as { id: string; href: string; subtitle: string }[]).find((i) => i.id === sg.rows[0].id);
    expect(hit?.href).toBe(`/sites/${site.id}?tab=snags`);
    expect(hit?.subtitle.startsWith(site.code)).toBe(true);
    const group = `TYPEGRP${Date.now()}`;
    const code = `GRP-${Date.now()}`;
    await db.query("INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, $2, 'Group probe')", [code, group]);
    const byType = await admin.api.call('get', `/search?q=${group}&types=warehouse_items`);
    expect((byType.body.groups[0].items as { title: string }[]).some((i) => i.title.startsWith(code))).toBe(true);
    expect((await nothing.api.call('get', `/search?q=${word}&types=snags`)).body.groups).toEqual([]);
  });

  it('leaves the tasks group out for a caller who may read no site, and warehouse_items without the warehouse right', async () => {
    const res = await nothing.api.call('get', '/search?q=item&types=tasks,warehouse_items');
    expect(res.status).toBe(200);
    expect(res.body.groups).toEqual([]);
  });

  it('finds a warehouse item by code or Arabic-normalised name for a warehouse viewer', async () => {
    const code = `SRCH-${Date.now()}`;
    await db.query("INSERT INTO warehouse_items (item_code, item_group, name, name_ar) VALUES ($1, 'WL', 'Search probe', 'كابل اختبار')", [code]);
    const res = await admin.api.call('get', `/search?q=${encodeURIComponent('كابل اختبار')}&types=warehouse_items`);
    expect(res.status).toBe(200);
    const g = res.body.groups[0];
    expect(g.type).toBe('warehouse_items');
    expect((g.items as { title: string }[]).some((i) => i.title.startsWith(code))).toBe(true);
  });
});

describe('GET /search paging and region filter (FT2-15, 0.15.8602)', () => {
  it('pages one group with offset and answers the page size and the snippet switch', async () => {
    const a = await makeSite(db, R, { prefix: 'UQP' });
    const b = await makeSite(db, R, { prefix: 'UQP' });
    const first = await admin.api.call('get', '/search?q=UQP&types=sites&limit=1');
    expect(first.status).toBe(200);
    expect(first.body.page_size).toBe(25);
    expect(first.body.show_snippets).toBe(true);
    expect(first.body.groups[0].truncated).toBe(true);
    const second = await admin.api.call('get', '/search?q=UQP&types=sites&limit=1&offset=1');
    expect(second.body.offset).toBe(1);
    expect(second.body.groups[0].items[0].id).not.toBe(first.body.groups[0].items[0].id);
    expect([a.code, b.code].some((c) => second.body.groups[0].items[0].title.startsWith(c))).toBe(true);
  });

  it('allows 50 per page for one group only, and an offset only for one group', async () => {
    expect((await admin.api.call('get', '/search?q=site&types=sites&limit=50')).status).toBe(200);
    expect((await admin.api.call('get', '/search?q=site&types=sites,tasks&limit=11')).status).toBe(422);
    expect((await admin.api.call('get', '/search?q=site&types=sites,tasks&offset=1')).status).toBe(422);
    expect((await admin.api.call('get', '/search?q=site&types=sites&offset=-1')).status).toBe(422);
    expect((await admin.api.call('get', '/search?q=site&types=sites&region_id=abc')).status).toBe(422);
  });

  it('keeps to one region, leaves out the groups without regions, and never widens the callers reach', async () => {
    const mine = await makeSite(db, R, { prefix: 'UQR' });
    const other = await makeSite(db, OTHER, { prefix: 'UQR' });
    const inR = await admin.api.call('get', `/search?q=UQR&types=sites&region_id=${R}`);
    const titles = (inR.body.groups[0]?.items ?? []).map((i: { title: string }) => i.title).join('|');
    expect(titles).toContain(mine.code);
    expect(titles).not.toContain(other.code);
    expect((await admin.api.call('get', `/search?q=a&types=people&region_id=${R}`)).status).toBe(422); // under two characters still refused
    const people = await admin.api.call('get', `/search?q=admin&types=people&region_id=${R}`);
    expect(people.body.groups).toEqual([]);
    const outside = await inRegion.api.call('get', `/search?q=${other.code}&types=sites&region_id=${OTHER}`);
    expect(outside.body.groups[0]?.items ?? []).toHaveLength(0);
  });
});

describe('POST /search/site-ids', () => {
  it('finds sites in reach, case-insensitively, and lists the others as not found in input order', async () => {
    const mine = await makeSite(db, R, { prefix: 'LST' });
    const far = await makeSite(db, OTHER, { prefix: 'LSO' });
    const res = await inRegion.api.call('post', '/search/site-ids', {
      ids: [mine.code.toLowerCase(), far.code, 'NO-SUCH-1', `  ${mine.code}  `, 'NO-SUCH-1'],
    });
    expect(res.status).toBe(200);
    expect(res.body.found.map((f: { id: string }) => f.id)).toEqual([mine.id]);
    expect(res.body.found[0].href).toBe(`/sites/${mine.id}`);
    expect(res.body.not_found).toEqual([far.code, 'NO-SUCH-1']);
  });

  it('refuses an empty list (422)', async () => {
    expect((await admin.api.call('post', '/search/site-ids', { ids: [] })).status).toBe(422);
  });
});

describe('GET /sites?site_codes=', () => {
  it('keeps only the listed Site IDs, from a list with commas, spaces and new lines', async () => {
    const a = await makeSite(db, R, { prefix: 'FLT' });
    const b = await makeSite(db, R, { prefix: 'FLT' });
    await makeSite(db, R, { prefix: 'FLT' });
    const res = await admin.api.call('get', `/sites?site_codes=${encodeURIComponent(`${a.code},\n${b.code.toLowerCase()} `)}`);
    expect(res.status).toBe(200);
    const ids = res.body.items.map((i: { id: string }) => i.id).sort();
    expect(ids).toEqual([a.id, b.id].sort());
  });
});

describe('typo-tolerant search (N-090, 0.15.865)', () => {
  it('a misspelled site name answers the trigram match with fuzzy true; an exact match keeps fuzzy false', async () => {
    const site = await makeSite(db, R, { prefix: 'SFZ' });
    await db.query("UPDATE sites SET name = 'Greenfield Antenna Park' WHERE id = $1", [site.id]);
    // exact substring: not fuzzy
    const exact = await inRegion.api.call('get', `/search?q=${encodeURIComponent('Greenfield')}&types=sites`);
    const eg = exact.body.groups[0];
    expect(eg.items.some((h: { title: string }) => h.title.includes('Greenfield Antenna Park'))).toBe(true);
    expect(eg.fuzzy).toBe(false);
    // one letter wrong: nothing exact, the trigram match finds it and is marked
    const miss = await inRegion.api.call('get', `/search?q=${encodeURIComponent('Grenfield Antenna')}&types=sites`);
    const mg = miss.body.groups[0];
    expect(mg.fuzzy).toBe(true);
    expect(mg.items.some((h: { title: string }) => h.title.includes('Greenfield Antenna Park'))).toBe(true);
    // out of reach: the fuzzy match is scoped like the exact one
    const other = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [OTHER], modules: null });
    const out = await other.api.call('get', `/search?q=${encodeURIComponent('Grenfield Antenna')}&types=sites`);
    expect(out.body.groups[0].items.every((h: { title: string }) => !h.title.includes('Greenfield Antenna Park'))).toBe(true);
  });
});
describe('GET /search: risks, issues, invoices and linked records', () => {
  const word = `zqrisk${Date.now().toString(36)}`;
  it('gives risks, issues and invoices their own group, opens the record, and finds a record through its link', async () => {
    const site = await makeSite(db, R, { prefix: 'SRL' });
    const adminId = (await db.query('SELECT id FROM users ORDER BY id LIMIT 1')).rows[0].id as string;
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, R, adminId, JSON.stringify(data)]);
    const risk = (await ins('risks', { title: `${word} flooding` })).rows[0];
    const issue = (await ins('issues', { title: 'plain issue', risk_entity_id: risk.entity_id })).rows[0];
    const inv = (await ins('invoices', { invoice_no: `${word}-INV` })).rows[0];
    try {
      const res = await admin.api.call('get', `/search?q=${word}&types=risks,issues,invoices,linked,registers&limit=10`);
      expect(res.status).toBe(200);
      const g = (t: string) => res.body.groups.find((x: { type: string }) => x.type === t);
      const ids = (t: string) => ((g(t)?.items ?? []) as { id: string }[]).map((i) => i.id);
      expect(ids('risks')).toContain(String(risk.id));
      expect(ids('invoices')).toContain(String(inv.id));
      expect(ids('issues')).not.toContain(String(issue.id));
      expect(ids('linked')).toContain(String(issue.id));
      expect(ids('registers')).not.toContain(String(risk.id));
      expect((g('risks').items as { id: string; href: string }[]).find((i) => i.id === String(risk.id))?.href).toBe(`/registers/risks?record=${risk.id}`);
    } finally {
      await db.query('DELETE FROM register_records WHERE id = ANY($1::uuid[])', [[risk.id, issue.id, inv.id]]);
    }
  });
});

describe('GET /search wiki pages (TEST2-34)', () => {
  it('finds an active wiki page for a Library viewer and leaves the group out without the right', async () => {
    const marker = `WikiSearch${Date.now()}`;
    await db.query(
      `INSERT INTO wiki_pages (team, title, slug, body, body_text) VALUES ('ops', $1, $2, '[]'::jsonb, $3)`,
      [`${marker} procedure`, marker.toLowerCase(), `${marker} body text`],
    );
    const viewer = await actor(app, db, { level: 'view', grants: G('library', 'view'), regions: [R], modules: null });
    const hit = await viewer.api.call('get', `/search?q=${marker}&types=wiki`);
    expect(hit.status).toBe(200);
    const group = hit.body.groups.find((g: { type: string }) => g.type === 'wiki');
    expect(group?.items[0]?.title).toContain(marker);
    expect(group?.items[0]?.href).toMatch(/^\/wiki\//);
    const denied = await nothing.api.call('get', `/search?q=${marker}&types=wiki`);
    expect(denied.body.groups.find((g: { type: string }) => g.type === 'wiki')).toBeUndefined();
  });
});
