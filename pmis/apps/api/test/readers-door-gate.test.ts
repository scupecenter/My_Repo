import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Settings and flag readers that are granted to the app role: each one proves a signed-in actor or a signed job inside its own body.
// doc_legal_hold_on_file/on_site are the documented accepted exception (1370): invoker trigger callers and the
// reset owner need them with no actor, and they return a hold uuid only.
const READERS = [
  'signoff_settings_json', 'signoff_doc_visible', 'pm_auto_json', 'pm_schedule_gates_json',
  'scan_everywhere_json', 'po_receipt_check_json', 'ent_lock_settings_json',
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
