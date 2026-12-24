// Tests for merge-gates.mjs (architectural audit items 1-6, 2026-12-21).
// Run: node --test pmis/tools/checks/merge-gates.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HOT_FILES, isHotFile, classifyConflict, ancestorChain, planWaves,
  migrationNumbersIn, migrationCollisions, nextFreeMigration, exactHeadGate,
  migrationClaimsIn, parseRegistry, claimConflicts, GUARD_FLOOR,
} from './merge-gates.mjs';

const pr = (number, baseRef, headRef, extra = {}) => ({
  number, baseRef, headRef, mergeable: true, checks: 'success', labels: [], ...extra,
});

test('hot files: handover, translations, openapi, schema and generated maps are hot; code is not', () => {
  for (const p of [
    'pmis/HANDOVER.md', 'pmis/apps/web/src/i18n/ar.json', 'pmis/apps/web/src/i18n/en.json',
    'pmis/contracts/openapi.yaml', 'pmis/apps/api/prisma/schema.prisma',
    'pmis/apps/web/src/api/schema.d.ts', 'pmis/docs/reference/migration-reservations.md',
    'pmis/docs/architecture/full-system.md', 'pmis/docs/architecture/merged-system.md',
    'pmis/docs/reference/relations-map.md', 'ARCHITECTURE.md',
  ]) assert.equal(isHotFile(p), true, p);
  assert.equal(isHotFile('pmis/apps/api/src/settings/data-reset.service.ts'), false);
  assert.ok(HOT_FILES.every((h) => h.path && h.source && h.generator));
});

test('classifyConflict: hot-only conflicts are regenerable, code conflicts are not', () => {
  assert.equal(classifyConflict(['pmis/HANDOVER.md', 'pmis/contracts/openapi.yaml']).kind, 'hot-only');
  assert.equal(classifyConflict(['pmis/HANDOVER.md', 'pmis/apps/api/src/a.ts']).kind, 'mixed');
  assert.equal(classifyConflict(['pmis/apps/api/src/a.ts']).kind, 'code');
  assert.deepEqual(classifyConflict(['pmis/HANDOVER.md']).regenerate, ['pmis/HANDOVER.md']);
});

test('ancestorChain: stacked chain is shown root-first and cycles are reported', () => {
  const prs = [pr(1, 'main', 'a'), pr(2, 'a', 'b'), pr(3, 'b', 'c')];
  assert.deepEqual(ancestorChain(prs[2], prs).chain.map((x) => x.number), [1, 2, 3]);
  assert.equal(ancestorChain(prs[2], prs).depth, 2);
  const cyclic = [pr(1, 'b', 'a'), pr(2, 'a', 'b')];
  assert.equal(ancestorChain(cyclic[0], cyclic).cycle, true);
});

test('planWaves: ancestors first, ready carriers first, #3497 absolutely last and alone', () => {
  const prs = [
    pr(10, 'main', 'x', { checks: 'failure' }),
    pr(11, 'x', 'y'),
    pr(12, 'main', 'z'),
    pr(3497, 'main', 'build/ren-s8-dir'),
    pr(13, 'main', 'w', { labels: ['priority'] }),
  ];
  const waves = planWaves(prs, { size: 2 });
  const flat = waves.flat();
  assert.ok(flat.indexOf(10) < flat.indexOf(11), 'ancestor before descendant');
  assert.equal(flat.at(-1), 3497);
  assert.deepEqual(waves.at(-1), [3497]);
  assert.ok(flat.indexOf(13) < flat.indexOf(12), 'priority label before ordinary ready');
  assert.ok(flat.indexOf(12) < flat.indexOf(10), 'green mergeable before failing');
});

test('planWaves: a descendant never jumps a required ancestor even when green', () => {
  const prs = [pr(20, 'main', 'a', { checks: 'pending' }), pr(21, 'a', 'b')];
  assert.deepEqual(planWaves(prs, { size: 10 }).flat(), [20, 21]);
});

test('migrationNumbersIn + collisions across open carriers', () => {
  assert.deepEqual(
    migrationNumbersIn(['pmis/apps/api/prisma/migrations/12340_steering_committee/migration.sql', 'pmis/db/sql/12340_steering_committee.sql', 'README.md']),
    [12340],
  );
  const hits = migrationCollisions([
    { number: 1, files: ['pmis/apps/api/prisma/migrations/13000_a/migration.sql'] },
    { number: 2, files: ['pmis/apps/api/prisma/migrations/13000_b/migration.sql'] },
    { number: 3, files: ['pmis/apps/api/prisma/migrations/13001_c/migration.sql'] },
  ]);
  assert.deepEqual(hits, [{ number: 13000, carriers: [1, 2] }]);
});

test('six-digit guard numbers are read everywhere: claims, registry, collisions, conflicts', () => {
  const files = [
    'pmis/apps/api/prisma/migrations/999661_external_monitoring_registry_guard/migration.sql',
    'pmis/db/sql/999661_external_monitoring_registry_guard.sql',
    'pmis/apps/api/prisma/migrations/999945_outbound_guard/migration.sql',
    'pmis/db/sql/935_merge_gate.sql',
  ];
  assert.deepEqual(migrationNumbersIn(files), [935, 999661, 999945]);
  assert.deepEqual(migrationClaimsIn(files).map((c) => `${c.number}_${c.name}`),
    ['935_merge_gate', '999661_external_monitoring_registry_guard', '999945_outbound_guard']);
  const registry = parseRegistry('| 999661 | external_monitoring_registry_guard | #4078 |\n| 999731 | arch46_excel_signed_default | #4051 |');
  assert.equal(registry.get(999661), 'external_monitoring_registry_guard');
  assert.equal(registry.get(999731), 'arch46_excel_signed_default');
  const hits = migrationCollisions([
    { number: 4078, files: ['pmis/apps/api/prisma/migrations/999661_alpha_guard/migration.sql'] },
    { number: 4051, files: ['pmis/db/sql/999661_beta_guard.sql'] },
    { number: 1, files: ['pmis/apps/api/prisma/migrations/999731_arch46_excel_signed_default/migration.sql'] },
  ]);
  assert.deepEqual(hits, [{ number: 999661, carriers: [4051, 4078] }]);
  const mainClaims = migrationClaimsIn(['pmis/apps/api/prisma/migrations/99966_m365_files_sharepoint_onedrive/migration.sql']);
  assert.deepEqual(claimConflicts([{ number: 999661, name: 'external_monitoring_registry_guard' }], { mainClaims, registry }), []);
  assert.equal(claimConflicts([{ number: 99966, name: 'external_monitoring_registry_guard' }], { mainClaims, registry }).length, 1);
  assert.equal(claimConflicts([{ number: 999731, name: 'other_guard' }], { mainClaims, registry }).length, 1);
});

test('nextFreeMigration: automatic reservation skips used, reserved and contested numbers', () => {
  assert.equal(nextFreeMigration({ used: [13000, 13001], reserved: [13002], contested: [13003], floor: 13000 }), 13004);
  assert.equal(nextFreeMigration({ used: [], reserved: [], contested: [], floor: 9600 }), 9600);
});

test('nextFreeMigration: never a low gap, and normal/guard ranges never steal each other', () => {
  // 9600 is free but far below the highest claim: allocating it would replay
  // the new migration before the objects it builds on (lexicographic order).
  assert.equal(nextFreeMigration({ used: [9600, 12611], reserved: [12340], floor: 9600 }), 12612);
  assert.equal(nextFreeMigration({ used: [12611, 99992], floor: 9600 }), 12612, 'guards do not push normal allocation');
  assert.equal(nextFreeMigration({ used: [12611, 99991, 99992], floor: GUARD_FLOOR }), 99993);
  assert.equal(nextFreeMigration({ used: [], floor: GUARD_FLOOR }), GUARD_FLOOR);
});

test('claimConflicts: same number different name on main or in the registry blocks; same claim passes', () => {
  const registry = parseRegistry('| 12340 | steering_committee | main |\n| 10602 | committee_policy_links | #3980 |');
  assert.equal(registry.get(12340), 'steering_committee');
  const mainClaims = migrationClaimsIn([
    'pmis/apps/api/prisma/migrations/12340_steering_committee/migration.sql',
    'pmis/db/sql/12340_steering_committee.sql',
    'pmis/apps/api/prisma/migrations/9669_pmo_allocation/migration.sql',
    'pmis/apps/api/prisma/migrations/9669_settings_registry_ai_reader/migration.sql',
  ]);
  assert.deepEqual(mainClaims.map((c) => `${c.number}_${c.name}`),
    ['9669_pmo_allocation', '9669_settings_registry_ai_reader', '12340_steering_committee']);
  // Re-union of the already-merged steering migration: no collision.
  assert.deepEqual(claimConflicts([{ number: 12340, name: 'steering_committee' }], { mainClaims, registry }), []);
  // A second committee claiming the steering number under another name blocks twice over.
  const hits = claimConflicts([{ number: 12340, name: 'second_committee' }], { mainClaims, registry });
  assert.equal(hits.length, 2);
  assert.ok(hits.every((h) => h.number === 12340 && h.claim === 'second_committee'));
  // Reserved in the registry but not yet on main: still blocks a different name.
  assert.equal(claimConflicts([{ number: 10602, name: 'other' }], { mainClaims, registry }).length, 1);
  assert.deepEqual(claimConflicts([{ number: 10602, name: 'committee_policy_links' }], { mainClaims, registry }), []);
  // Historical duplicate on main: an existing claimant passes, a third blocks.
  assert.deepEqual(claimConflicts([{ number: 9669, name: 'pmo_allocation' }], { mainClaims, registry }), []);
  assert.equal(claimConflicts([{ number: 9669, name: 'third_claimant' }], { mainClaims, registry }).length, 1);
  // A genuinely free number passes.
  assert.deepEqual(claimConflicts([{ number: 12612, name: 'new_work' }], { mainClaims, registry }), []);
});

test('exactHeadGate: only all-success on the exact head passes; cancelled/pending/failure block', () => {
  const ok = exactHeadGate({ headSha: 'abc', checks: [
    { name: 'API', headSha: 'abc', status: 'completed', conclusion: 'success' },
    { name: 'Merge gate', headSha: 'abc', status: 'completed', conclusion: 'success' },
  ], required: ['API', 'Merge gate'] });
  assert.equal(ok.pass, true);
  for (const conclusion of ['failure', 'cancelled', 'timed_out', null]) {
    const r = exactHeadGate({ headSha: 'abc', checks: [
      { name: 'API', headSha: 'abc', status: conclusion ? 'completed' : 'in_progress', conclusion },
    ], required: ['API'] });
    assert.equal(r.pass, false, String(conclusion));
  }
  const stale = exactHeadGate({ headSha: 'abc', checks: [
    { name: 'API', headSha: 'old', status: 'completed', conclusion: 'success' },
  ], required: ['API'] });
  assert.equal(stale.pass, false, 'a green check on an old head is not a pass');
  const missing = exactHeadGate({ headSha: 'abc', checks: [], required: ['API'] });
  assert.equal(missing.pass, false);
  assert.deepEqual(missing.blockers, ['API: missing']);
});
