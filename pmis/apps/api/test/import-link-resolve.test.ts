import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Links review gap 19 (migration 4330): the data upload resolves a link typed as the record number. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4330_import_link_resolve_number', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4330_import_link_resolve_number.sql'), 'utf8');

describe('import link resolve by number (4330)', () => {
  it('the prisma mirror is byte-identical to db/sql', () => {
    expect(sql).toBe(mirror);
  });

  it('adds exactly the three read-only doors; no table, no column, no key', () => {
    for (const f of ['imp_link_number_fields(text[])', 'imp_link_resolve_data(p_key text, p_data jsonb, p_site uuid)', 'imp_link_resolve_errors(p_key text, p_data jsonb, p_site uuid)']) {
      expect(sql).toContain(`FUNCTION ${f}`);
    }
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).not.toMatch(/INSERT INTO public?.?register_links/i);
    expect(sql).not.toMatch(/INSERT INTO settings/i);
  });

  it('resolves inside the link definition: target state, record type, filters, regions, same site', () => {
    expect(sql).toContain('x.state = k.target_state');
    expect(sql).toContain('x.record_type = k.target_record_type');
    expect(sql).toContain('register_link_filter_ok');
    expect(sql).toContain('app_region_read');
    expect(sql).toContain('wf_actor_regions');
    expect(sql).toContain('x.site_id = p_site');
    expect(sql).toContain('LIMIT 2');
  });

  it('matches the plain label fields only, case-insensitive and trimmed', () => {
    expect(sql).toContain("string_to_array(t.tok, '|')");
    expect(sql).toContain("lower(btrim(coalesce(x.data ->> f, ''))) = lower(v)");
  });

  it('keeps the undeclared vehicle link resolvable by the plate number', () => {
    expect(sql).toContain("ARRAY['plate_no']::text[]");
    expect(sql).toContain("y.field_code = 'vehicle_id'");
  });

  it('reports unmatched and ambiguous numbers on the cell, and patches the staging in place once', () => {
    expect(sql).toContain("'link_not_found'");
    expect(sql).toContain("'link_ambiguous'");
    expect(sql).toContain("position('imp_link_resolve' IN def) = 0");
    expect(sql).toContain('imp_link_resolve_data(p_key, clean, s.id)');
    expect(sql).toContain('imp_link_resolve_errors(p_key, clean, s.id)');
  });
});
