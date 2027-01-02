import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Settings and flag readers that are granted to the app role: each one proves a signed-in actor or a signed job inside its own body.
const READERS = [
  'signoff_settings_json', 'signoff_doc_visible', 'doc_legal_hold_on_file', 'doc_legal_hold_on_site', 'pm_auto_json', 'pm_schedule_gates_json',
  'scan_everywhere_json', 'po_receipt_check_json', 'ent_lock_settings_json', 'wh_store_stock_levels', 'wh_bins_settings_json', 'warehouse_item_bins_list', 'time_cfg',
];
const dir = join(__dirname, '../../../db/sql');
const files = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();

describe('settings readers are signed-context doors', () => {
  for (const fn of READERS) {
    it(`${fn}: the last definition in db/sql checks an actor or a signed job`, () => {
      let last = '';
      for (const f of files) {
        const s = readFileSync(join(dir, f), 'utf8');
        const re = new RegExp(`CREATE OR REPLACE FUNCTION (?:public\\.)?${fn}\\s*\\(`, 'g');
        let m: RegExpExecArray | null;
        while ((m = re.exec(s))) last = s.slice(m.index, s.indexOf('$$;', m.index + 1));
      }
      if (!last) return; // not defined on this branch
      expect(last).toContain('public.app_actor() IS NULL');
      expect(last).toContain("public.app_ctx_get('job_name') IS NULL");
      expect(last).not.toContain("app_ctx() ->> 'job_name'");
    });
  }
});
