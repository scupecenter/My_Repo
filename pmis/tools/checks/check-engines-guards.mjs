#!/usr/bin/env node
/**
 * Engines guards (unified audit 2026-12-28, engines batch 3/3).
 * One ratchet for the fragmentation the audit measured; every baseline
 * below is shrink-only. A new violation fails the pull request that
 * introduces it; removing one deletes its baseline entry in the same
 * change. Never add a baseline row to make a run pass.
 *
 *  1. Engine duplication: no new outbox/queue/deliveries table beyond
 *     the 19 measured (audit said 8 outbox; static CREATE TABLE count
 *     is 19 incl. queue/deliveries). New side effects ride
 *     automation_event_outbox (4297) or an existing channel table.
 *  2. Scheduler: no new setInterval outside the Unified Job Scheduler
 *     wheel and the measured legacy files (34 calls / 27 files).
 *     New loops register on unifiedScheduler with a job-gate code.
 *  3. Contracts single source: the 16 shared modules live once in
 *     packages/contracts; api copies are generated at install/build time
 *     and gitignored (sync-contracts-shared.mjs). A missing canonical
 *     module, a drifted generated copy, or a generated copy that stops
 *     being gitignored fails.
 *  4. OpenAPI baseline: contract operations without a controller are at
 *     zero: #4512 deleted 28 of the original 29 lines and #4509 serves the
 *     last one, PATCH /groups/{group_id} (check-openapi-routes.mjs owns the
 *     exact match). Any new unserved operation fails.
 *  5. Dead web exports: zero. The 240-row baseline (552 exports in total,
 *     incl. rows the stale baseline had missed) was de-exported; the
 *     baseline file is empty and any new dead export fails
 *     (check-dead-web-exports.mjs owns the exact match).
 *  6. parseLimit: a controller reading a `limit` query must route it
 *     through parseLimit (common/cursor.ts, 1..200) — no raw Number().
 *  7. External Sham: user-visible "Sham EPM" in api/src is at zero after
 *     #4525 (item 330, Workspace); any reintroduction fails. Internal
 *     identifiers (env/savepoint/definer) are the naming carrier's scope
 *     and are not counted here.
 *  8. Raw SQL: $queryRawUnsafe/$executeRawUnsafe stay at zero.
 *  9. Docs automation: relations-map.md and its generator exist as a
 *     pair; the generator --check in CI owns freshness (816/809 count
 *     reconciliation lives in generate-diagrams.mjs). This guard only
 *     fails if one half of the pair disappears.
 * 10. Unification ratchets: live settings tables, live triggers and
 *     controller routes only shrink from the measured baselines below.
 *
 * Usage: node pmis/tools/checks/check-engines-guards.mjs [repo-root]
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASELINES = {
  outboxTables: [
    'ai48_outbox', 'automation_event_outbox', 'integration_deliveries',
    'integration_outbox', 'm365_decision_queue', 'mail_outbox',
    'mail_outbox_attachments', 'outbound_deliveries', 'perf57_outbox',
    'plc15_outbox', 'plc22_outbox', 'plc28_outbox', 'plc_governance_outbox',
    'pmo_demand_project_queue', 'pmo_gate_decision_deliveries',
    'pmo_gate_execution_queue', 'steering_connect_alert_deliveries',
    'support_ticket_deliveries', 'zoom_sync_queue',
  ],
  setIntervalFiles: 27,
  setIntervalCalls: 34,
  contractsTwins: [
    ['pmis/apps/api/src/ask/ask-bundle.ts', 'pmis/packages/contracts/src/shared/ask-bundle.ts'],
    ['pmis/apps/api/src/ask/plc-draft-ask.rules.ts', 'pmis/packages/contracts/src/shared/plc-draft-ask.rules.ts'],
    ['pmis/apps/api/src/automation-suite/automation-suite.types.ts', 'pmis/packages/contracts/src/shared/automation-suite.types.ts'],
    ['pmis/apps/api/src/common/system-identifier.ts', 'pmis/packages/contracts/src/shared/system-identifier.ts'],
    ['pmis/apps/api/src/contract-lifecycle/contract-lifecycle.types.ts', 'pmis/packages/contracts/src/shared/contract-lifecycle.types.ts'],
    ['pmis/apps/api/src/document-lifecycle/document-engine.shared.ts', 'pmis/packages/contracts/src/shared/document-engine.shared.ts'],
    ['pmis/apps/api/src/engines/graph.ts', 'pmis/packages/contracts/src/shared/graph.ts'],
    ['pmis/apps/api/src/exports/report-calendar.types.ts', 'pmis/packages/contracts/src/shared/report-calendar.types.ts'],
    ['pmis/apps/api/src/meetings/meetings.types.ts', 'pmis/packages/contracts/src/shared/meetings.types.ts'],
    ['pmis/apps/api/src/messages/link-url.ts', 'pmis/packages/contracts/src/shared/link-url.ts'],
    ['pmis/apps/api/src/platform/ui-pref-options.ts', 'pmis/packages/contracts/src/shared/ui-pref-options.ts'],
    ['pmis/apps/api/src/qr/qr-labels.rules.ts', 'pmis/packages/contracts/src/shared/qr-labels.rules.ts'],
    ['pmis/apps/api/src/registers/quality-capa.rules.ts', 'pmis/packages/contracts/src/shared/quality-capa.rules.ts'],
    ['pmis/apps/api/src/reports/report-library.ts', 'pmis/packages/contracts/src/shared/report-library.ts'],
    ['pmis/apps/api/src/reports/report-template.ts', 'pmis/packages/contracts/src/shared/report-template.ts'],
    ['pmis/apps/api/src/wiki/wiki.types.ts', 'pmis/packages/contracts/src/shared/wiki.types.ts'],
  ],
  openapiUnserved: 0, // #4512 deleted 28 and #4509 served the last PATCH /groups/{group_id}; baseline file is zero
  deadWebExports: 0,
  shamEpmMentions: 0, // measured on the #4527+#4525 union tree: #4525 (item 330) renamed every external mention to Workspace (was 126)
  settingsTables: 11, // union of carrier #4544 with main dc865b99: main measured 11, carrier adds no *settings* table (audit_anchor_state is sealed state, INT-13); exact union count, shrink-only from here
  distinctTriggers: 445, // union of carrier #4544 with main dc865b99: main measured 442, carrier adds automation_outbox_consumer_trg (202612311100), itsm_ticket_enqueue_trg (202612311103), ai_visual_enqueue_run_trg (202612311105); exact union count, shrink-only from here
  controllerRoutes: 3260, // RUN-02 union with main 78452ba9: +1 door GET /settings/system-health/ci-gates; exact union count, shrink-only from here
  // was 3259, // union of carrier #4544 with main dc865b99: main measured 3255, carrier adds 4 doors (GET+PUT connections/public-url, POST connections/itsm/{key}/webhook, POST connections/{key}/acceptance); exact union count, shrink-only from here
  settingsTables: 9, // measured live *settings* tables on the #4529 union with main 2cbcc43baa7a (18 on main; 99999981 drops 10 domain tables, adds settings_history); #4545 migrations 999642-999648 and #3345 marketplace migrations add no settings table, so the union with main a50341c8334f stays 9
  distinctTriggers: 424, // measured live triggers on the #4529 union with main 89b71f260e8c (420 on the union with main ae2aea54c73e: 99999981 drops the 375 per-key settings guard triggers and adds the 1 central guard, merged 9999998 recreates its 3 ui.product_name triggers on the same function, merged #4522 99999987 adds zz_automation_settings_changed_scoped; +3 from merged #4526 zz_register_domain_emit, zz_warehouse_emit, wh_receipt_invoice_trg, measured 793 on main by RLS heavy job 162026989145); +1 cache_invalidate_ from #4545 migration 999642 (its settings/roles/users NOTIFY triggers); #3345 adds no trigger, shrink-only from the union count
  controllerRoutes: 3106, // 3067 measured on main eec552edaf34 + 24 Marketplace/Updater doors from #3345 + 12 architecture-ops doors from #4545 + 3 net new Activation doors from #4067, each measured on its union; shrink-only from here
};

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist') walk(p, exts, out);
    } else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

export function checkEngines(root, baselines = BASELINES) {
  const failures = [];
  const counts = {};
  const rel = (p) => relative(root, p).split('\\').join('/');
  const apiSrc = join(root, 'pmis/apps/api/src');
  const apiFiles = walk(apiSrc, ['.ts']);

  // 1. engine duplication: outbox/queue tables in migrations
  const migFiles = walk(join(root, 'pmis/apps/api/prisma/migrations'), ['.sql']).sort();
  // Live objects, not history: migrations apply in name order, so a table or
  // trigger a later migration drops no longer counts. Counting every CREATE
  // ever written would fail the union that unifies (9999996 drops 10 domain
  // settings tables and 375 per-key guard triggers, adds settings_history
  // and the one central trigger) for doing exactly the unification.
  const liveTables = new Set();
  const liveTriggers = new Map(); // name -> guard-family flag
  for (const f of migFiles) {
    const text = readFileSync(f, 'utf8');
    const events = [];
    for (const m of text.matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+(?:public\.)?"?([a-z0-9_]+)/gi)) {
      events.push([m.index, 'createTable', m[1].toLowerCase()]);
    }
    for (const m of text.matchAll(/DROP TABLE(?: IF EXISTS)?\s+(?:public\.)?"?([a-z0-9_]+)/gi)) {
      events.push([m.index, 'dropTable', m[1].toLowerCase()]);
    }
    for (const m of text.matchAll(/CREATE TRIGGER\s+([a-z0-9_]+)[\s\S]{0,8000}?EXECUTE (?:FUNCTION|PROCEDURE)\s+(?:public\.)?([a-z0-9_]+)/gi)) {
      events.push([m.index, 'createTrigger', m[1].toLowerCase(), m[2].toLowerCase() === 'settings_guarded_keys']);
    }
    for (const m of text.matchAll(/DROP TRIGGER(?: IF EXISTS)?\s+([a-z0-9_]+)/gi)) {
      events.push([m.index, 'dropTrigger', m[1].toLowerCase()]);
    }
    // 9999996 drops every per-key guard trigger by function, not by name.
    const guardDrop = text.indexOf("p.proname = 'settings_guarded_keys'");
    if (guardDrop !== -1 && text.includes('DROP TRIGGER IF EXISTS %I ON public.settings')) {
      events.push([guardDrop, 'dropGuardTriggers', '']);
    }
    events.sort((a, b) => a[0] - b[0]);
    for (const [, kind, name, guard] of events) {
      if (kind === 'createTable') { liveTables.add(name); }
      else if (kind === 'dropTable') liveTables.delete(name);
      else if (kind === 'createTrigger') liveTriggers.set(name, Boolean(guard));
      else if (kind === 'dropTrigger') liveTriggers.delete(name);
      else if (kind === 'dropGuardTriggers') {
        for (const [n, g] of liveTriggers) if (g) liveTriggers.delete(n);
      }
    }
  }
  const tables = new Set([...liveTables].filter((n) => /(outbox|queue|deliveries)/.test(n)));
  counts.outboxTables = tables.size;
  for (const t of tables) {
    if (!baselines.outboxTables.includes(t)) {
      failures.push(`new outbox/queue table ${t}: ride automation_event_outbox or an existing channel (engines guard 1)`);
    }
  }

  // 2 + 6 + 7 + 8 over api/src
  let intervalFiles = 0; let intervalCalls = 0; let unsafe = 0; let shamExternal = 0;
  for (const f of apiFiles) {
    const r = rel(f);
    const text = readFileSync(f, 'utf8');
    const calls = (text.match(/\bsetInterval\s*\(/g) || []).length;
    if (calls > 0 && !r.endsWith('jobs/unified-scheduler.ts')) {
      intervalFiles += 1; intervalCalls += calls;
    }
    unsafe += (text.match(/\$(?:query|execute)RawUnsafe/g) || []).length;
    if (/\.controller\.ts$/.test(r) && (/Number\s*\([^)]*\blimit\b/.test(text)
        || (/['"]limit['"]/.test(text) && !text.includes('parseLimit') && /Number\s*\(/.test(text)))) {
      failures.push(`${r}: limit query parsed without parseLimit (engines guard 6)`);
    }
    shamExternal += (text.match(/Sham EPM/g) || []).length;
  }
  counts.setIntervalFiles = intervalFiles;
  counts.setIntervalCalls = intervalCalls;
  counts.rawUnsafe = unsafe;
  counts.shamEpmMentions = shamExternal;
  if (intervalFiles > baselines.setIntervalFiles || intervalCalls > baselines.setIntervalCalls) {
    failures.push(`setInterval grew to ${intervalCalls} calls/${intervalFiles} files (baseline ${baselines.setIntervalCalls}/${baselines.setIntervalFiles}): register on unifiedScheduler (engines guard 2)`);
  }
  if (unsafe > 0) failures.push(`raw SQL unsafe calls: ${unsafe}, must stay 0 (engines guard 8)`);
  if (shamExternal > baselines.shamEpmMentions) {
    failures.push(`external Sham EPM mentions grew to ${shamExternal} (baseline ${baselines.shamEpmMentions}) (engines guard 7)`);
  }

  // 3. contracts single source: canonical in packages/contracts, generated
  // api copy gitignored and (when present) byte-identical to the source.
  let twinsChecked = 0;
  const gitignoreLines = existsSync(join(root, '.gitignore'))
    ? readFileSync(join(root, '.gitignore'), 'utf8').split('\n') : [];
  for (const [a, b] of baselines.contractsTwins) {
    const pa = join(root, a); const pb = join(root, b);
    if (!existsSync(pb)) {
      failures.push(`canonical shared contract missing: ${b} (engines guard 3)`);
      continue;
    }
    twinsChecked += 1;
    if (!gitignoreLines.includes(a)) {
      failures.push(`generated shared contract not gitignored (second source): ${a} (engines guard 3)`);
    }
    if (existsSync(pa) && readFileSync(pa, 'utf8') !== readFileSync(pb, 'utf8')) {
      failures.push(`generated shared contract drift: ${a} != ${b}; regenerate, never edit the copy (engines guard 3)`);
    }
  }
  counts.contractsTwinsChecked = twinsChecked;

  // 4 + 5. shrink-only baselines
  const openapiBaseline = join(root, 'pmis/tools/checks/openapi-routes-baseline.txt');
  if (!existsSync(openapiBaseline)) failures.push('openapi-routes-baseline.txt missing (engines guard 4)');
  if (existsSync(openapiBaseline)) {
    const rows = readFileSync(openapiBaseline, 'utf8').split('\n')
      .filter((l) => /^(GET|POST|PUT|PATCH|DELETE) \//.test(l)).length;
    counts.openapiUnserved = rows;
    if (rows > baselines.openapiUnserved) {
      failures.push(`openapi unserved operations grew to ${rows} (baseline ${baselines.openapiUnserved}) (engines guard 4)`);
    }
  }
  const deadBaseline = join(root, 'pmis/tools/checks/dead-web-exports-baseline.txt');
  if (!existsSync(deadBaseline)) failures.push('dead-web-exports-baseline.txt missing (engines guard 5)');
  if (existsSync(deadBaseline)) {
    const rows = readFileSync(deadBaseline, 'utf8').split('\n').filter(Boolean).length;
    counts.deadWebExports = rows;
    if (rows > baselines.deadWebExports) {
      failures.push(`dead web exports baseline grew to ${rows} (baseline ${baselines.deadWebExports}) (engines guard 5)`);
    }
  }

  // 9. docs automation pair
  const mapDoc = existsSync(join(root, 'pmis/docs/reference/relations-map.md'));
  const generator = existsSync(join(root, 'pmis/tools/quality/architecture/generate-diagrams.mjs'));
  counts.docsPair = mapDoc && generator ? 'present' : 'partial';
  if (mapDoc !== generator) {
    failures.push('relations-map.md / generate-diagrams.mjs pair broken (engines guard 9)');
  }

  // 10. unification ratchets: live settings tables / triggers / routes only shrink
  const settingsTables = new Set([...liveTables].filter((n) => n.includes('settings')));
  counts.settingsTables = settingsTables.size;
  counts.distinctTriggers = liveTriggers.size;
  let routes = 0;
  for (const f of apiFiles) {
    if (/\.controller\.ts$/.test(rel(f))) routes += (readFileSync(f, 'utf8').match(/@(?:Get|Post|Put|Patch|Delete)\(/g) || []).length;
  }
  counts.controllerRoutes = routes;
  if (settingsTables.size > baselines.settingsTables) failures.push(`settings tables grew to ${settingsTables.size} (baseline ${baselines.settingsTables}): declare in settings_registry (engines guard 10)`);
  if (liveTriggers.size > baselines.distinctTriggers) failures.push(`live triggers grew to ${liveTriggers.size} (baseline ${baselines.distinctTriggers}): emit through automation_emit_event (engines guard 10)`);
  if (routes > baselines.controllerRoutes) failures.push(`controller routes grew to ${routes} (baseline ${baselines.controllerRoutes}): reuse an existing door (engines guard 10)`);

  return { failures, counts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] || join(fileURLToPath(import.meta.url), '..', '..', '..', '..'));
  const { failures, counts } = checkEngines(root);
  console.log('engines guards counts:', JSON.stringify(counts));
  if (failures.length) {
    for (const f of failures) console.error('FAIL', f);
    process.exit(1);
  }
  console.log('engines guards: ok');
}
