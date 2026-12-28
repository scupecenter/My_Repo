#!/usr/bin/env node
// REL-17/18/19/20/25 static guard (migrations 12810-12814): the five
// migrations exist with byte-identical db/sql mirrors, none of them patches
// a function body by text anchor or names a legacy definer role, the
// catalogue scans filter relkind IN ('r','p') so views are never altered,
// and the seeded kinds/link types and self-checks are present. The live
// half (orphan counts, enforce switches, FK validation) runs inside the
// migrations themselves and raises there.
// Run: node tools/checks/check-relations-closure.mjs
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIGRATIONS = [
  '12810_rel17_entity_kinds_link_types',
  '12811_rel18_register_links_typed_enforced',
  '12812_rel19_fk_polymorphic_closure',
  '12813_rel20_evidence_restrict_void',
  '12814_rel25_engine_unification_views',
  '12900_rel_tail_qr_mapping_parity',
];
const BANNED = ['pg_get_' + 'functiondef', 'pmis_' + 'definer'];
const REQUIRED = {
  '12810_rel17_entity_kinds_link_types': ["'asset'", "'warehouse_serial'", "'om_ticket'", "'pm_plan'", "'contract'", "'portfolio'", "'programme'", "'handover_batch'", "'meeting'", "'installed_at'", "'component_of'", "'covered_by'", "'supplied_under'", "'replaced_by'", "'caused_by'", "'evidence_of'", 'entity_graph'],
  '12811_rel18_register_links_typed_enforced': ['link_type', 'register_field_targets', 'rel_register_link_health', 'still untyped'],
  '12812_rel19_fk_polymorphic_closure': ["relkind IN ('r','p')", 'polymorphic_ref_registry', 'link_column_gaps', 'NOT VALID', 'unclassified'],
  '12813_rel20_evidence_restrict_void': ["relkind IN ('r','p')", 'ON DELETE RESTRICT', 'om_record_void', 'rel_no_hard_delete', 'evidence CASCADE'],
  '12814_rel25_engine_unification_views': ['engine_records_all', 'engine_events_all', 'engine_outbox_all', 'steering_committees_all', 'engine_family_counts'],
  '12900_rel_tail_qr_mapping_parity': ['rel_tail_bind', '12900 asset branch', 'rel_link_mapping_queue', 'rel_register_links_reenforce', 'engine_family_parity', 'steering_votes_all'],
};
const failures = [];
for (const name of MIGRATIONS) {
  const mig = join(root, 'apps/api/prisma/migrations', name, 'migration.sql');
  const mirror = join(root, 'db/sql', `${name}.sql`);
  if (!existsSync(mig)) { failures.push(`missing migration ${name}`); continue; }
  if (!existsSync(mirror)) { failures.push(`missing mirror db/sql/${name}.sql`); continue; }
  const sql = readFileSync(mig, 'utf8');
  if (sql !== readFileSync(mirror, 'utf8')) failures.push(`mirror differs for ${name}`);
  for (const banned of BANNED) if (sql.includes(banned)) failures.push(`${name} contains ${banned}`);
  for (const needle of REQUIRED[name]) if (!sql.includes(needle)) failures.push(`${name} is missing ${needle}`);
}
if (failures.length) {
  console.error('relations closure check failed:');
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
console.log('relations closure ok (12810-12814, 12900)');
