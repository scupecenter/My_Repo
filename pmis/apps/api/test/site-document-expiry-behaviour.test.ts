import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, superDb } from "./helpers";
import { addAssignment, makeSite, newRole, Site } from "./wf-helpers";

/**
 * Migration 4133 (gap 18): site documents are a source of the expiry radar (`expiry.radar`, entry `site_documents`, disabled by default). Approved slots of types
 * that track expiry, on active sites, notice the uploader of the current file when active and in scope, once per slot, date and lead step. Notice only.
 */
const REGION = 5;
const U = Math.random().toString(36).slice(2, 8).toUpperCase();
let db: PgClient;
let uploader: string;
let outsider: string;
let saved: unknown;

const day = async (n: number): Promise<string> => (await db.query(`SELECT (cal_today() + $1::int)::text AS d`, [n])).rows[0].d as string;
const notices = async (u: string, site: Site): Promise<{ title: string; link: string }[]> =>
  (await db.query(`SELECT title, link FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1 AND title LIKE $2 ORDER BY created_at, title`, [u, `%${site.code}%`])).rows;
const setEnabled = (on: boolean) =>
  db.query(`UPDATE settings SET value = jsonb_set(value, '{registers,site_documents,enabled}', to_jsonb($1::boolean), true) WHERE key = 'expiry.radar'`, [on]);
const slot = async (site: Site, o: { hasExpiry?: boolean; status?: string; validTo?: number | null; by?: string }): Promise<{ id: string; typeName: string }> => {
  const typeName = `Radar doc ${U}${Math.random().toString(36).slice(2, 5)}`;
  const dt = await db.query(`INSERT INTO document_types (code, name_en, has_expiry, updated_at) VALUES ($1, $2, $3, now()) RETURNING id`, [`RD${U}${Math.random().toString(36).slice(2, 6).toUpperCase()}`, typeName, o.hasExpiry ?? true]);
  const s = await db.query(
    `INSERT INTO document_slots (site_id, region_id, doc_type_id, status, valid_to) VALUES ($1, $2, $3, $4::"DocStatus", CASE WHEN $5::int IS NULL THEN NULL ELSE cal_today() + $5::int END) RETURNING id`,
    [site.id, REGION, dt.rows[0].id, o.status ?? "approved", o.validTo === undefined ? 20 : o.validTo],
  );
  await db.query(
    `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
     VALUES ($1, gen_random_uuid(), 'd.pdf', 'd.pdf', $2, 'application/pdf', 10, 'x', $3)`,
    [s.rows[0].id, `rd/${U}/${s.rows[0].id}`, o.by ?? uploader],
  );
  return { id: s.rows[0].id as string, typeName };
};

beforeAll(async () => {
  db = await superDb();
  saved = (await db.query(`SELECT value #> '{registers,site_documents}' AS v FROM settings WHERE key = 'expiry.radar'`)).rows[0]?.v ?? null;
  const role = await newRole(db);
  uploader = (await makeUser(db, { status: "active" })).id;
  outsider = (await makeUser(db, { status: "active" })).id;
  await addAssignment(db, uploader, { roleId: role, regions: [REGION], modules: ["sites"] });
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = jsonb_set(value, '{registers,site_documents}', $1::jsonb, true) WHERE key = 'expiry.radar'`, [JSON.stringify(saved)]);
  await db?.end();
});

describe("site document expiry in the radar (4133)", () => {
  it("ships as a disabled entry: nothing is noticed until it is switched on", async () => {
    expect(saved).toMatchObject({ field: "valid_to", enabled: false, lead_days: [30, 14, 7] });
    const site = await makeSite(db, REGION);
    await slot(site, {});
    await db.query("SELECT expiry_radar_notify()");
    expect(await notices(uploader, site)).toEqual([]);
  });

  it("notices the uploader once per slot, date and lead step; not unapproved, no-expiry-type, no-date or inactive-site slots; and changes no slot", async () => {
    await setEnabled(true);
    const ok = await makeSite(db, REGION);
    const s1 = await slot(ok, { validTo: 20 });
    const notApproved = await makeSite(db, REGION);
    await slot(notApproved, { status: "uploaded" });
    const noType = await makeSite(db, REGION);
    await slot(noType, { hasExpiry: false });
    const noDate = await makeSite(db, REGION);
    await slot(noDate, { validTo: null });
    const inactive = await makeSite(db, REGION);
    await slot(inactive, {});
    await db.query(`UPDATE sites SET is_active = false WHERE id = $1`, [inactive.id]);
    const far = await makeSite(db, REGION);
    await slot(far, { validTo: 90 });

    await db.query("SELECT expiry_radar_notify()");
    const got = await notices(uploader, ok);
    expect(got).toHaveLength(1);
    expect(got[0]!.title).toBe(`Expiry in 30 days or less: ${ok.code} / ${s1.typeName} (${await day(20)})`);
    expect(got[0]!.link).toBe(`/sites/${ok.id}?tab=documents`);
    for (const s of [notApproved, noType, noDate, inactive, far]) expect(await notices(uploader, s)).toEqual([]);

    await db.query("SELECT expiry_radar_notify()");
    expect(await notices(uploader, ok)).toHaveLength(1);

    await db.query(`UPDATE document_slots SET valid_to = cal_today() + 12 WHERE id = $1`, [s1.id]);
    await db.query("SELECT expiry_radar_notify()");
    expect((await notices(uploader, ok)).map((n) => n.title)).toContain(`Expiry in 14 days or less: ${ok.code} / ${s1.typeName} (${await day(12)})`);
    expect((await db.query(`SELECT status::text AS s FROM document_slots WHERE id = $1`, [s1.id])).rows[0].s).toBe("approved");
  });

  it("an uploader who is out of scope is not noticed", async () => {
    const site = await makeSite(db, REGION);
    await slot(site, { by: outsider });
    await db.query("SELECT expiry_radar_notify()");
    expect(await notices(outsider, site)).toEqual([]);
  });

  it("an expired approved slot gives an Expired notice inside the overdue window", async () => {
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{registers,site_documents,overdue_days}', '30'::jsonb, true) WHERE key = 'expiry.radar'`);
    const site = await makeSite(db, REGION);
    const s = await slot(site, { validTo: -3 });
    await db.query("SELECT expiry_radar_notify()");
    expect((await notices(uploader, site)).map((n) => n.title)).toEqual([`Expired: ${site.code} / ${s.typeName} (${await day(-3)})`]);
  });
});

describe("expired candidates and disposal block reasons (item 13)", () => {
  it("an expired slot is a candidate; a legal hold blocks it and nothing is deleted (negative)", async () => {
    await setEnabled(true);
    const site = await makeSite(db, REGION);
    const s = await slot(site, { validTo: -5 });
    const before = (await db.query(`SELECT site_document_disposal_block_reason($1, NULL) AS b`, [s.id])).rows[0].b;
    expect(before).toBeNull();
    await db.query(
      `INSERT INTO legal_holds (scope, site_id, region_id, reason, placed_by) VALUES ('site', $1, $2, 'item13 test hold', $3)`,
      [site.id, REGION, uploader],
    );
    try {
      const blocked = (await db.query(`SELECT site_document_disposal_block_reason($1, NULL) AS b`, [s.id])).rows[0].b;
      expect(blocked).toBe("legal_hold");
      const files = (await db.query(`SELECT count(*)::int AS n FROM document_files WHERE slot_id = $1 AND withdrawn_at IS NULL`, [s.id])).rows[0].n;
      expect(files).toBe(1);
    } finally {
      await db.query(`UPDATE legal_holds SET released_at = now(), released_by = $2, release_reason = 'test done' WHERE site_id = $1 AND released_at IS NULL`, [site.id, uploader]);
    }
  });
});
