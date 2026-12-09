import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(join(__dirname, '../../../db/sql/1066_record_checklists.sql'), 'utf8');
const body = (name: string) => {
  const i = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  return sql.slice(i, sql.indexOf('END $$;', i));
};

describe('record checklist doors', () => {
  it.each(['checklist_can_edit', 'checklist_remove'])('%s demands a signed-in actor before it reads anything', (fn) => {
    const b = body(fn);
    const gate = b.indexOf('public.app_actor() IS NULL');
    expect(gate).toBeGreaterThan(-1);
    expect(gate).toBeLessThan(b.indexOf('task_checklist_items') === -1 ? b.length : b.indexOf('task_checklist_items'));
    expect(b).toContain("USING ERRCODE = 'insufficient_privilege'");
  });
});
