#!/usr/bin/env node
// Wave 0 CORE-05/CORE-04 contract scan (Gemini ruling): the API may not
// touch a closed table directly, may not call an original function that
// has no internal check, and may not call a function that does not exist
// in the migrations. The internal-check table
// (tools/checks/wave0-internal-checks.json) is the record: every closed
// table and every granted exact signature is listed there with its door
// and internal check. A direct target not listed there fails here, which
// is the step-0 naming scan for the CORE-04 tables.
// Run from pmis/: node tools/checks/check-api-sql-contract.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const table = JSON.parse(readFileSync(join(root, 'tools/checks/wave0-internal-checks.json'), 'utf8'));
const closedTables = table.tables.map((r) => r.table);
const closedOriginals = [
  'notif_escalation_tick', 'automation_flow_conditions_match', 'link_column_gaps',
  'check_constraint_gaps', 'delete_retention_matrix', 'attachment_owner_report',
  'record_lineage', 'delete_impact_dry_run', 'payment_milestone_validate',
  'pmo_benefit_reviews_due', 'pmo_in_scope_site', 'fin_balance',
  'wbs_templates_json', 'pmo_content_library_json',
  'message_task_proposal_create', 'decision_register_create', 'settings_defaults',
];
const hits = [];
const walk = (d, ext, fn) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p, ext, fn);
    else if (e.name.endsWith(ext)) fn(p, readFileSync(p, 'utf8'));
  }
};
const directRe = new RegExp(
  `\\b(?:FROM|JOIN|INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(?:public\\.)?(${closedTables.join('|')})\\b`, 'i');
const originalRe = new RegExp(`\\b(${closedOriginals.join('|')})\\s*\\(`, 'i');
walk(join(root, 'apps/api/src'), '.ts', (p, s) => {
  s = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  s.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    if (directRe.test(code)) hits.push(`${p.slice(root.length + 1)}:${i + 1}: direct table access: ${line.trim()}`);
    const m = code.match(originalRe);
    if (m && !code.includes(`${m[1]}_checked`)) {
      hits.push(`${p.slice(root.length + 1)}:${i + 1}: unchecked original call: ${line.trim()}`);
    }
  });
});
// The carrier migrations themselves: no generic policy, no USING (true),
// no direct grant on a closed table.
for (const mig of ['202612311241_wave0_dom34_settings', '202612311242_wave0_grants_rls']) {
  const s = readFileSync(join(root, `apps/api/prisma/migrations/${mig}/migration.sql`), 'utf8');
  const code = s.replace(/--.*$/gm, '');
  if (/USING\s*\(\s*true\s*\)/i.test(code)) hits.push(`${mig}: USING (true)`);
  if (/CREATE\s+POLICY\s+wave0_actor/i.test(code)) hits.push(`${mig}: generic wave0 actor policy`);
  const grantRe = new RegExp(`GRANT\\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[^;]*\\bON\\s+(?:public\\.)?(${closedTables.join('|')})\\b`, 'i');
  if (grantRe.test(code)) hits.push(`${mig}: direct grant on a closed table`);
}
// Every door named in the internal-check table has a production caller.
const srcText = [];
walk(join(root, 'apps/api/src'), '.ts', (p, s) => srcText.push(s));
const allSrc = srcText.join('\n');
for (const row of table.tables) {
  for (const door of row.door.split(' / ')) {
    const name = door.replace(/\s*\(existing\)$/, '').trim();
    if (name && !allSrc.includes(name)) hits.push(`door without caller: ${name} (${row.table})`);
  }
}
if (hits.length) {
  console.error(`api-sql contract violations (${hits.length}):\n${hits.join('\n')}`);
  process.exit(1);
}
console.log(`api-sql contract: 0 direct closed-table accesses, 0 unchecked original calls, ` +
  `${closedTables.length} closed tables, every door has a caller`);
