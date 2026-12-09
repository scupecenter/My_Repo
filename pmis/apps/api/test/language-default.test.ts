import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 4581 (settings deep review item 23): language joins the appearance dimensions. ui_pref_options() lists it with
 * ('default', 'ar', 'en'), ui_pref_defaults() defaults it to 'default' (as before: the person's own saved language, else the code
 * language), and ui_prefs_sanitize() accepts the listed values and drops anything else, like every other dimension.
 */
let db: PgClient;

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('language appearance dimension (4581)', () => {
  it('lists language in the options with the three values', async () => {
    const o = (await db.query('SELECT ui_pref_options() AS j')).rows[0]!.j as Record<string, string[]>;
    expect(o.language).toEqual(['default', 'ar', 'en']);
  });

  it("defaults language to 'default'", async () => {
    const j = (await db.query('SELECT ui_pref_defaults() AS j')).rows[0]!.j as Record<string, string>;
    expect(j.language).toBe('default');
  });

  it('sanitizes a valid language and drops an invalid one', async () => {
    const ok = (await db.query(`SELECT ui_prefs_sanitize('{"language": "ar", "density": "compact"}'::jsonb) AS j`)).rows[0]!.j as Record<string, string>;
    expect(ok).toEqual({ language: 'ar', density: 'compact' });
    const bad = (await db.query(`SELECT ui_prefs_sanitize('{"language": "fr"}'::jsonb) AS j`)).rows[0]!.j as Record<string, string>;
    expect(bad).toEqual({});
  });
});
