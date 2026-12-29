#!/usr/bin/env node
/**
 * Unification guards (decision 520, GEMINI-UNIFY-20261223-03/04/06/07/08/09/10).
 *
 * The eight fragmentation areas and the three anti-duplication guardrails of
 * decision 520, enforced on every pull request inside the mandatory
 * "RLS coverage" job (no ninth required check is added):
 *
 *  1. Database door ratchet (area 4): no new raw SQL ($queryRaw/$executeRaw)
 *     outside db/ and engines/, and no new direct PMO -> DbService import,
 *     beyond the shrink-only lists in tools/quality/architecture/baseline.json.
 *     That gate previously ran only on main/nightly (quality-tools); a new
 *     raw query now fails the pull request that introduces it. Route through
 *     DbCallService / DbDoorService or an engine instead.
 *  2. Single Owner (guardrail 1; areas 1/2/3/6): no new decisions/proposals
 *     table outside steering_* (the one owner, #4270), no new rule-engine
 *     file beside alert_rules / link_triggers / automation_flows /
 *     ai48_triggers, no new table component beside the one TanStack engine
 *     (TableEngine.tsx is the only @tanstack/react-table importer), and no
 *     new outbound channel adapter outside the central channel registry.
 *  3. Schema-Driven before any new screen (guardrail 2; area 7): no new
 *     admin_set_* write door and no new settings .tsx page beyond the
 *     baseline. A future register or setting is declared as data in
 *     register_definitions / settings_registry and rendered by the one
 *     schema-driven component (RegistryKeyCards over the settings engine),
 *     not as a new page plus a new admin_set_* function.
 *  5. Environment closure (items 334/335): no direct process.env reader in
 *     api/src beyond the shrink-only processEnvFiles baseline (empty) and
 *     the named processEnvInfraExceptions (config/config.ts loadConfig and
 *     common/infra-env.ts for the standalone CLI). Functional values belong
 *     in settings_registry; secret/infrastructure values are parsed by
 *     loadConfig and installed at bootstrap.
 *  4. PMO facades (area 8): every pmo* API folder belongs to exactly one of
 *     the four domain facades (planning, governance, risk, reporting) in
 *     unification-baseline.json. Files stay where they are to avoid merge
 *     conflicts (decision 520); a new pmo* folder must join a facade, and a
 *     folder in two facades or none fails here.
 *
 * Baselines are shrink-only: when a unification removes an entry, delete its
 * baseline row in the same pull request. Never add a row to make a run pass.
 * The only pre-recorded exceptions are the in-flight carriers named in
 * unification-baseline.json, open before this guard existed.
 *
 * Usage: node pmis/tools/checks/check-unification-guards.mjs [repo-root]
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name !== 'node_modules' && name !== 'dist') walk(p, exts, out);
    } else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

export function checkUnification(root, baseline, archBaseline) {
  const failures = [];
  const rel = (p) => relative(root, p).split('\\').join('/');
  const read = (p) => readFileSync(p, 'utf8');
  const apiSrc = join(root, 'pmis/apps/api/src');
  const apiTest = join(root, 'pmis/apps/api/test');
  const webSrc = join(root, 'pmis/apps/web/src');
  const apiFiles = walk(apiSrc, ['.ts']);
  const apiTestFiles = walk(apiTest, ['.ts']);

  // 1. Database door ratchet (area 4), same lists as the architecture gate.
  const rawAllow = new Set(archBaseline.rawSqlOutsideDbEngines || []);
  const pmoDbAllow = new Set(archBaseline.pmoDirectDb || []);
  for (const f of apiFiles) {
    const r = rel(f);
    const dir = r.split('/')[4] || '';
    const text = read(f);
    if (dir !== 'db' && dir !== 'engines' && (text.includes('$queryRaw') || text.includes('$executeRaw')) && !rawAllow.has(r)) {
      failures.push(`new raw SQL outside db/engines beyond baseline: ${r}; route through DbCallService/DbDoorService or an engine (decision 520 area 4)`);
    }
    if (dir.startsWith('pmo') && /from\s+['"][^'"]*db\/db\.service['"]/.test(text) && !pmoDbAllow.has(r)) {
      failures.push(`new direct PMO->DbService import beyond baseline: ${r}; use the platform DbDoorService (decision 520 area 4)`);
    }
  }

  // 2a. Single Owner: decisions/proposals tables live in steering_* only.
  // Only an actual table reference counts: a SQL table position
  // (FROM/JOIN/INTO/UPDATE/TABLE/REFERENCES), a quoted table name, or a
  // CREATE TABLE in a migration. A bare identifier is not a table: settings
  // fields and config keys such as route_proposals_to_plc_decisions (a
  // boolean routing flag naming the already-baselined plc_decisions table,
  // migration 12623) and function names must not fail this gate, and no
  // baseline row is added for them. Table creation stays gated without
  // exception: a CREATE TABLE with a routing-style name still fails, as
  // does any SQL reference to a non-baselined table.
  const tableAllow = new Set(baseline.proposalDecisionTables);
  const tableName = '[a-z][a-z0-9_]*_(?:proposals|decisions|change_requests)';
  const sqlTableRe = new RegExp(
    `\\b(?:from|join|into|update|table|references)\\s+(?:if\\s+(?:not\\s+)?exists\\s+)?(?:[a-z][a-z0-9_]*\\.)?"?(${tableName})\\b`,
    'gi',
  );
  const quotedTableRe = new RegExp(`["'\`](?:public\\.)?(${tableName})["'\`]`, 'g');
  const seenTables = new Set();
  const quotedTables = new Set();
  for (const f of [...apiFiles, ...apiTestFiles]) {
    const text = read(f);
    for (const m of text.matchAll(sqlTableRe)) seenTables.add(m[1].toLowerCase());
    for (const m of text.matchAll(quotedTableRe)) quotedTables.add(m[1]);
  }
  const migrations = walk(join(root, 'pmis/apps/api/prisma/migrations'), ['.sql']);
  for (const f of migrations) {
    for (const m of read(f).matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+(?:public\.)?"?([a-z0-9_]+)"?/gi)) {
      if (/_(proposals|decisions|change_requests)$/.test(m[1])) seenTables.add(m[1]);
    }
  }
  // A quoted routing key (…_to_<table>) whose target is the steering_*
  // owner or an already-baselined table names that existing table; it does
  // not create or reference a new one. SQL and CREATE TABLE matches above
  // get no such exemption.
  for (const t of quotedTables) {
    const target = t.split('_to_').pop();
    if (target !== t && (target.startsWith('steering_') || tableAllow.has(target))) continue;
    seenTables.add(t);
  }
  for (const t of seenTables) {
    if (!t.startsWith('steering_') && !tableAllow.has(t)) {
      failures.push(`new decisions/proposals table outside the steering_* owner: ${t}; route it through the unified steering engine (decision 520 guardrail 1)`);
    }
  }

  // 2b. Single Owner: no new rule-engine file beside the four known engines.
  const ruleAllow = new Set(baseline.ruleEngineFiles);
  const ruleRe = /(alert-rules|link-triggers|automation-flows|ai48[^/]*trigger|rule-engine|rules-engine)/;
  for (const f of apiFiles) {
    const r = rel(f);
    if (ruleRe.test(r) && !ruleAllow.has(r)) {
      failures.push(`new rule-engine file outside the unified rule owner: ${r}; extend the one Event -> Condition -> Action engine (decision 520 guardrail 1)`);
    }
  }

  // 2c. Single Owner: one table component over @tanstack/react-table.
  const tableCompAllow = new Set(baseline.tableComponents);
  const componentsDir = join(webSrc, 'components');
  if (existsSync(componentsDir)) {
    for (const name of readdirSync(componentsDir)) {
      if (/Table\.tsx$/.test(name) && !tableCompAllow.has(name)) {
        failures.push(`new table component outside the one table engine: pmis/apps/web/src/components/${name}; build on TableEngine/StandardTable (decision 520 area 6)`);
      }
    }
  }
  for (const f of walk(webSrc, ['.ts', '.tsx'])) {
    const r = rel(f);
    if (r !== 'pmis/apps/web/src/components/TableEngine.tsx' && read(f).includes('@tanstack/react-table')) {
      failures.push(`@tanstack/react-table imported outside the one table engine: ${r}; TableEngine.tsx is the single owner (decision 520 area 6)`);
    }
  }

  // 2d. Single Owner: outbound channels register in the central registry only.
  const adapterAllow = new Set(baseline.channelAdapterFiles);
  for (const f of apiFiles) {
    const r = rel(f);
    if ((r.endsWith('.adapter.ts') || /\bcreateAdapters\b/.test(read(f))) && !adapterAllow.has(r)
        && r !== 'pmis/apps/api/src/integrations/outbound.service.ts') {
      failures.push(`new outbound channel adapter outside the central channel registry: ${r}; register it in notifications/channel-registry (decision 520 area 3)`);
    }
  }

  // 3. Schema-Driven before any new screen (guardrail 2; area 7).
  const adminAllow = new Set(baseline.adminSetFunctions);
  const seenAdmin = new Set();
  for (const f of apiFiles) {
    for (const m of read(f).matchAll(/\b(admin_set_[a-z0-9_]+)\b/g)) seenAdmin.add(m[1]);
  }
  for (const fn of seenAdmin) {
    if (!adminAllow.has(fn)) {
      failures.push(`new admin_set_* write door: ${fn}; declare the setting in settings_registry and write through the one settings engine door (decision 520 guardrail 2)`);
    }
  }
  const pageAllow = new Set(baseline.settingsPages);
  const settingsDir = join(webSrc, 'pages/settings');
  if (existsSync(settingsDir)) {
    for (const name of readdirSync(settingsDir)) {
      if (name.endsWith('.tsx') && !name.includes('.test.') && !pageAllow.has(name)) {
        failures.push(`new settings page outside the schema-driven engine: pmis/apps/web/src/pages/settings/${name}; declare it in settings_registry and render it with the one schema-driven component (decision 520 guardrail 2)`);
      }
    }
  }

  // 4. PMO facades (area 8): exactly one facade per pmo* folder.
  const facadeOf = new Map();
  for (const [facade, folders] of Object.entries(baseline.pmoFacades)) {
    for (const folder of folders) {
      if (facadeOf.has(folder)) failures.push(`PMO folder in two facades: ${folder} (${facadeOf.get(folder)} and ${facade})`);
      facadeOf.set(folder, facade);
    }
  }
  if (existsSync(apiSrc)) {
    for (const name of readdirSync(apiSrc)) {
      if (name.startsWith('pmo') && statSync(join(apiSrc, name)).isDirectory() && !facadeOf.has(name)) {
        failures.push(`PMO folder in no facade: pmis/apps/api/src/${name}; assign it to planning, governance, risk or reporting in unification-baseline.json (decision 520 area 8)`);
      }
    }
  }

  // 5. Environment closure (items 334/335) and settings duplication guard
  // (decisions 782/783), one pass over api/src.
  const envAllow = new Set([...(baseline.processEnvFiles || []), ...(baseline.processEnvInfraExceptions || [])]);
  // Measured on main 7391012dc86d, shrink-only: the TS settings_changed
  // emitter (service + its settings-changed.ts subject/dedupe helper) is
  // removed by #4522 and direct makeVault construction by the
  // vaultForConfig carrier; until they merge these exact files are the
  // baseline, and any new file fails. Delete rows as carriers land.
  const emitterAllow = new Set(baseline.settingsChangedEmitterFiles || []);
  const vaultAllow = new Set(baseline.makeVaultFiles || []);
  const routeOwner = new Map();
  for (const f of apiFiles) {
    const r = rel(f);
    const text = read(f);
    if (!emitterAllow.has(r) && /automation_emit_event\([^)]*'settings_changed'|emit\w*\(\s*'settings_changed'|settingsChangedDedupe|settingsChangedSubject/.test(text)) {
      failures.push(`second settings_changed emitter in TypeScript: ${r}; the database trigger on settings/settings_scoped is the one owner (decisions 782/783)`);
    }
    if (r !== 'pmis/apps/api/src/integrations/framework/secret-vault.ts' && !vaultAllow.has(r) && /\bmakeVault\s*\(/.test(text)) {
      failures.push(`direct makeVault construction: ${r}; build the one vault through vaultForConfig (decisions 782/783)`);
    }
    if (/process\.env\b/.test(text) && !envAllow.has(r)) {
      failures.push(`new direct process.env reader: ${r}; functional values go through settings_registry, secret/infrastructure values through loadConfig (APP_CONFIG) (items 334/335, decisions 782/783)`);
    }
    if (r.endsWith('.controller.ts')) {
      for (const cm of text.matchAll(/@Controller\(([^)]*)\)/g)) {
        const pm = cm[1].match(/path\s*:\s*'([^']*)'|path\s*:\s*"([^"]*)"|'([^']*)'|"([^"]*)"/);
        const prefix = pm ? (pm[1] ?? pm[2] ?? pm[3] ?? pm[4] ?? '') : '';
        const rest = text.slice(cm.index + cm[0].length);
        const next = rest.indexOf('@Controller(');
        const segment = next === -1 ? rest : rest.slice(0, next);
        for (const rm of segment.matchAll(/@(Get|Post|Put|Patch|Delete|All)\(\s*(?:'([^']*)'|"([^"]*)"|)/g)) {
          const route = rm[2] ?? rm[3] ?? '';
          const full = [prefix, route].filter(Boolean).join('/');
          const key = `${rm[1].toUpperCase()} /${full}`;
          const owner = routeOwner.get(key);
          if (owner && owner !== r) {
            failures.push(`duplicate controller route ${key}: ${owner} and ${r}; one route, one owner (decisions 782/783)`);
          } else {
            routeOwner.set(key, r);
          }
        }
      }
    }
  }
  const sqlMirrors = walk(join(root, 'pmis/db/sql'), ['.sql']);
  for (const f of [...migrations, ...sqlMirrors]) {
    const dir = rel(f).split('/').slice(-2)[0] || '';
    const num = Number(((rel(f).split('/').pop() || '').match(/^(\d+)_/) || (dir.match(/^(\d+)_/) || []))[1] || 0);
    if (num <= 12730) continue;
    for (const m of read(f).matchAll(/CREATE TABLE(?: IF NOT EXISTS)?\s+(?:public\.)?"?([a-z0-9_]+)"?/gi)) {
      if (m[1].endsWith('_settings') && !['settings', 'settings_scoped', 'settings_registry'].includes(m[1])) {
        failures.push(`new parallel settings table ${m[1]} in ${dir}; declare keys in settings_registry and store through the one settings engine (decisions 782/783)`);
      }
    }
    // Central settings guard (9999996): a guarded key is declared in
    // settings_registry (guarded = true); a new per-key trigger on settings
    // is the fragmentation the one central trigger replaced.
    // 9999998_workspace_external_name merged before the central guard and
    // recreates its 3 ui.product_name triggers executing the same
    // settings_guarded_keys function; 9999996 sorts before it, so it cannot
    // drop them. That one merged migration (and its mirror) is exempt;
    // every later per-key trigger still fails.
    const mergedPerKey = rel(f).includes('9999998_workspace_external_name');
    if (num > 9999996 && !mergedPerKey && /CREATE TRIGGER[^;]*ON\s+(?:public\.)?settings\b[^;]*WHEN\s*\([^)]*\.key\s*=/i.test(read(f))) {
      failures.push(`new per-key settings guard trigger in ${dir}; declare the key guarded in settings_registry and let the one central trigger enforce it (9999996)`);
    }
  }

  return failures;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(process.argv[2] || join(here, '../../..'));
  const baseline = JSON.parse(readFileSync(join(here, 'unification-baseline.json'), 'utf8'));
  const archBaseline = JSON.parse(readFileSync(join(root, 'pmis/tools/quality/architecture/baseline.json'), 'utf8'));
  const failures = checkUnification(root, baseline, archBaseline);
  if (failures.length) {
    console.error(`unification guards FAILED (${failures.length}):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log('unification guards OK: database door ratchet, single owner, schema-driven screens, PMO facades, environment closure, settings duplication guard (decision 520, items 334/335, decisions 782/783)');
}
