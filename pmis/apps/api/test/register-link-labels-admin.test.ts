import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Links review gap 35 (migration 4332, contract 0.15.4332): Settings > Register links edits the label fields and the record type. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '4332_register_link_labels_admin', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4332_register_link_labels_admin.sql'), 'utf8');
const contract = readFileSync(join(__dirname, '..', '..', '..', 'contracts', 'openapi.yaml'), 'utf8');

describe('register link labels admin (4332)', () => {
  it('the prisma mirror is byte-identical to db/sql', () => {
    expect(sql).toBe(mirror);
  });

  it('adds the syntax helper and replaces only the two doors of 0713; no table, no column, no key', () => {
    expect(sql).toContain('FUNCTION register_link_label_fields_ok(p_target text, p_lf jsonb)');
    expect(sql).toContain('FUNCTION register_link_catalogue()');
    expect(sql).toContain('FUNCTION admin_register_link_catalogue_save(p_links jsonb, p_reason text, p_version integer DEFAULT NULL)');
    expect(sql).not.toMatch(/CREATE TABLE/i);
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).not.toMatch(/INSERT INTO settings/i);
    expect(sql.match(/INSERT INTO public\.register_links/g) ?? []).toHaveLength(1); // only the door's own insert of a new link, no seed
  });

  it('the catalogue answers the label fields, and the register, field and target of a link never change', () => {
    expect(sql).toContain("'label_fields', to_jsonb(k.label_fields)");
    expect(sql).toContain('A declared link keeps its target; switch it off instead.');
    expect(sql).toContain('A link is switched off, never removed.');
  });

  it('validates the record type against the target register and the label fields against its fields', () => {
    expect(sql).toContain('ANY (d.record_types)');
    expect(sql).toContain("'unknown_record_type'");
    expect(sql).toContain('register_link_label_fields_ok(o.target_register');
    expect(sql).toContain("'a|b, field>key, @party");
  });

  it('validates only what changes, so the seeded lists pass through', () => {
    expect(sql).toContain("IS DISTINCT FROM o.target_record_type");
    expect(sql).toContain("IS DISTINCT FROM to_jsonb(o.label_fields)");
  });

  it('keeps the admin gate, the reason, the version check and the audit of 0713', () => {
    expect(sql).toContain("calc_require_admin('settings', true)");
    expect(sql).toContain('calc_require_reason(p_reason)');
    expect(sql).toContain('precondition_failed');
    expect(sql).toContain("'register_links_update'");
  });

  it('the contract names the new field and keeps target_state read only', () => {
    expect(contract).toContain('0.15.4332');
    expect(contract).toContain('label_fields: { type: array, items: { type: string }');
    expect(contract).toContain("target_state: { type: string, description: 'Read only: the state a record must have to be picked or accepted.' }");
  });
});
