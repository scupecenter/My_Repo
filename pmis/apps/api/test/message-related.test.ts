import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Gap 26 of the links/relations report: a message thread may be about one record. Pure file checks; the SQL and the API run against a database elsewhere. */
const sql = readFileSync(join(__dirname, '../../../db/sql/4333_message_related.sql'), 'utf8');
const prisma = readFileSync(join(__dirname, '../prisma/migrations/4333_message_related/migration.sql'), 'utf8');
const contract = readFileSync(join(__dirname, '../../../contracts/openapi.yaml'), 'utf8');

describe('message thread related record (migration 4333)', () => {
  it('the db/sql mirror is byte-identical to the prisma migration', () => {
    expect(prisma).toBe(sql);
  });

  it('adds the nullable kind and id with the pair and kind checks', () => {
    expect(sql).toContain('ADD COLUMN related_kind text');
    expect(sql).toContain('ADD COLUMN related_id uuid');
    expect(sql).toContain('(related_kind IS NULL) = (related_id IS NULL)');
    expect(sql).toContain("related_kind IN ('site', 'task', 'record')");
  });

  it('checks visibility with the module view and the region, like the Linked records panel', () => {
    expect(sql).toContain('msg_can_see_related');
    expect(sql).toContain("wf_actor_regions(m, 'view')");
    expect(sql).toContain('app_region_read(g, r)');
  });

  it('replaces msg_start with the five-argument shape, owned by pmis_definer and granted to pmis_app', () => {
    expect(sql).toContain('DROP FUNCTION public.msg_start(uuid, text, text)');
    expect(sql).toContain('FUNCTION public.msg_start(p_to uuid, p_subject text, p_body text, p_related_kind text DEFAULT NULL, p_related_id uuid DEFAULT NULL)');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.msg_can_see_related(text, uuid) TO pmis_app');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.msg_start(uuid, text, text, text, uuid) TO pmis_app');
  });

  it('is additive in the contract', () => {
    expect(contract).toContain('- 0.15.4333 (2026-12-03): a message thread may be about one record');
    expect(contract).toContain('MessageThreadRelated:');
  });
});
