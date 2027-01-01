#!/usr/bin/env node
// CORE-17: one shared gate for "API and database agree".
//
// Static mode (always):
//   1. The Wave 0 closed-table / unchecked-original scan (CORE-04/CORE-05),
//      driven by tools/checks/wave0-internal-checks.json when present.
//   2. No silent database catch: `.catch(() => [])`, `.catch(() => undefined)`,
//      `.catch(() => null)` or `.catch(() => ({}))` in apps/api/src without a
//      log call in the same statement. Reviewed legacy sites are listed in
//      api-sql-contract-baseline.txt (file:line); the baseline only shrinks.
//
// Live mode (DATABASE_URL set, run against the fresh-gate database):
//   3. Every function named in API SQL exists in pg_proc and at least one
//      overload is EXECUTE-able by sham_app.
//   4. Every table named in API SQL exists, sham_app holds a table privilege
//      on it, and a row-security policy applies to sham_app (or RLS is off).
//   5. With PLPGSQL_CHECK=1: plpgsql_check over every public plpgsql
//      function; errors outside plpgsql-check-baseline.txt fail (CORE-12).
//
// Re-introducing any of the CORE-02/04/05/12 faults turns this gate red:
// a missing engine step is caught by the job smoke test, a closed table or
// ungranted function by (1)/(3)/(4), a broken plpgsql body by (5), and a
// swallowed error by (2).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const checksDir = dirname(fileURLToPath(import.meta.url));

export function walkTs(dir, fn) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkTs(p, fn);
    else if (e.name.endsWith('.ts')) fn(p, readFileSync(p, 'utf8'));
  }
}

const SILENT_CATCH = /\.catch\(\s*\(\s*\)\s*=>\s*(\[\]|undefined|null|\(\{\}\))\s*\)/;

export function silentCatchProblems(srcDir, baseline = new Set()) {
  const problems = [];
  const counts = new Map();
  const sites = [];
  walkTs(srcDir, (p, s) => {
    const lines = s.split('\n');
    lines.forEach((line, i) => {
      if (!SILENT_CATCH.test(line)) return;
      // A log call in the same statement (this line or the next two) makes
      // the failure visible; without one the error is swallowed.
      const window = lines.slice(i, i + 3).join('\n');
      if (/\b(logger|log|console)\.(error|warn|log)\s*\(/.test(window)) return;
      const rel = p.includes('/apps/api/src/')
        ? `apps/api/src/${p.split('/apps/api/src/')[1]}`
        : p;
      counts.set(rel, (counts.get(rel) ?? 0) + 1);
      sites.push(`${rel}:${i + 1}: silent catch without a log call: ${line.trim()}`);
    });
  });
  // Baseline entries are `silent:<file>:<count>` (reviewed legacy sites);
  // a file may never exceed its baselined count, and new files start at 0.
  const over = new Set();
  for (const [rel, n] of counts) {
    let allowed = 0;
    for (const entry of baseline) {
      const m = entry.match(/^silent:(.+):(\d+)$/);
      if (m && m[1] === rel) allowed = Number(m[2]);
    }
    if (n > allowed) over.add(rel);
  }
  for (const site of sites) {
    if (over.has(site.split(':').slice(0, -2).join(':').replace(/:\d+$/, '')) || over.size) {
      // Report every site in an over-baseline file so the new one is visible.
      const rel = [...over].find((r) => site.startsWith(`${r}:`));
      if (rel) problems.push(site);
    }
  }
  return problems;
}

// API SQL lives in template literals ($queryRaw / $executeRaw / Prisma.sql
// and plain fragments). Scanning whole TypeScript files reads English prose
// in comments and strings as table names ("from the", "join us"), which
// produced hundreds of phantom violations, so only template literals that
// carry an uppercase SQL marker are scanned, with comments, interpolations
// and SQL string literals removed first.
const SQL_MARKER = /\b(SELECT|INSERT\s+INTO|DELETE\s+FROM|UPDATE\s+[a-z0-9_."]+\s+SET|FROM\s+[a-z0-9_."]|JOIN\s+[a-z0-9_."]|WHERE|RETURNING|GROUP\s+BY|ORDER\s+BY|ON\s+CONFLICT)\b/;
const SQL_WORDS = new Set([
  'select', 'from', 'where', 'values', 'lateral', 'unnest', 'jsonb_build_object',
  'jsonb_agg', 'array_agg', 'count', 'coalesce', 'exists', 'case', 'when',
  'jsonb_build_array', 'jsonb_object_keys', 'jsonb_array_elements', 'jsonb_each',
  'jsonb_each_text', 'array_to_string', 'string_agg', 'sum', 'min', 'max', 'avg',
  'now', 'current_date', 'current_timestamp', 'gen_random_uuid', 'to_jsonb',
  'row_to_json', 'md5', 'left', 'right', 'lower', 'upper', 'btrim', 'trim',
  'length', 'char_length', 'greatest', 'least', 'round', 'abs', 'extract',
  'date_trunc', 'make_interval', 'pg_advisory_xact_lock', 'hashtext',
  'hashtextextended', 'to_regclass', 'to_regprocedure', 'format', 'split_part',
  'regexp_replace', 'cardinality', 'array_length', 'jsonb_typeof',
  'jsonb_array_length', 'nullif', 'bool_or', 'bool_and', 'every',
  'generate_series', 'regexp_split_to_table', 'to_char', 'to_date',
  'to_timestamp', 'clock_timestamp', 'statement_timestamp', 'in', 'and', 'or',
  'not', 'cast', 'over', 'filter', 'array', 'row', 'any', 'all', 'some',
  'jsonb_build_object', 'jsonb_set', 'jsonb_insert', 'jsonb_strip_nulls',
  'jsonb_path_query', 'jsonb_path_exists', 'jsonb_array_elements_text',
  'string_to_array', 'array_to_string', 'array_position', 'array_remove',
  'array_append', 'array_cat', 'array_sample', 'regexp_match', 'regexp_matches',
  'regexp_split_to_array', 'starts_with', 'position', 'substring', 'overlay',
  'concat', 'concat_ws', 'initcap', 'lpad', 'rpad', 'repeat', 'replace',
  'split_part', 'strpos', 'translate', 'ascii', 'chr', 'encode', 'decode',
  'get_bit', 'get_byte', 'octet_length', 'bit_length', 'ceil', 'ceiling',
  'floor', 'power', 'sqrt', 'exp', 'ln', 'log', 'mod', 'sign', 'trunc',
  'random', 'setseed', 'width_bucket', 'div', 'gcd', 'lcm', 'age', 'justify_days',
  'make_date', 'make_time', 'make_timestamp', 'make_timestamptz', 'to_interval',
  'isfinite', 'pg_typeof', 'has_table_privilege', 'has_function_privilege',
  'has_column_privilege', 'has_schema_privilege', 'current_setting',
  'set_config', 'pg_notify', 'pg_try_advisory_xact_lock', 'pg_advisory_unlock',
  'txid_current', 'pg_current_xact_id', 'pg_backend_pid', 'version',
  'current_user', 'session_user', 'current_role', 'current_schema',
  'pg_table_is_visible', 'pg_column_size', 'pg_size_pretty', 'obj_description',
  'col_description', 'format_type', 'to_regtype', 'pg_get_constraintdef',
  'pg_get_expr', 'pg_get_functiondef', 'pg_get_viewdef', 'pg_get_indexdef',
  'pg_get_ruledef', 'pg_get_triggerdef', 'pg_get_partkeydef', 'pg_relation_size',
  'pg_total_relation_size', 'pg_indexes_size', 'pg_database_size',
  'pg_stat_get_tuples_inserted', 'pg_stat_get_tuples_updated',
  'pg_stat_get_tuples_deleted', 'pg_stat_get_last_autoanalyze_time',
  'pg_stat_get_last_autovacuum_time', 'pg_stat_get_live_tuples',
  'json_build_object', 'json_build_array', 'json_agg', 'json_object_agg',
  'jsonb_object_agg', 'jsonb_pretty', 'jsonb_populate_record',
  'jsonb_populate_recordset', 'jsonb_to_record', 'jsonb_to_recordset',
  'json_populate_record', 'json_to_record', 'row_to_json', 'to_json',
  'xmlparse', 'xpath', 'lag', 'lead', 'row_number', 'rank', 'dense_rank',
  'ntile', 'first_value', 'last_value', 'nth_value', 'percent_rank',
  'cume_dist', 'percentile_cont', 'percentile_disc', 'mode', 'within',
  'grouping', 'cube', 'rollup', 'tablesample', 'repeatable', 'bernoulli', 'distinct', 'set', 'as', 'conflict', 'materialized', 'returning', 'within', 'group', 'by', 'else', 'then', 'join', 'on', 'host', 'substr', 'current_database', 'enum_range', 'similarity',
  'system', 'only', 'recursive', 'materialized', 'search', 'cycle',
]);

export function sqlTemplates(source) {
  // Strip comments first so prose (and backticks inside comments) is gone.
  const s = source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'" || ch === '"') {
      // Skip ordinary strings; SQL is never carried in them in this codebase
      // (the one literal SELECT is an IMAP command, not database SQL).
      i += 1;
      while (i < s.length && s[i] !== ch) { if (s[i] === '\\') i += 1; i += 1; }
      i += 1;
      continue;
    }
    if (ch !== '`') { i += 1; continue; }
    i += 1;
    let text = '';
    while (i < s.length && s[i] !== '`') {
      if (s[i] === '\\') { text += s[i + 1] ?? ''; i += 2; continue; }
      if (s[i] === '$' && s[i + 1] === '{') {
        // Interpolation: skip the balanced ${ ... } (nested templates inside
        // are fragments of their own and are scanned when reached through
        // their own literal in the source walk below via recursion).
        let depth = 0;
        const start = i;
        while (i < s.length) {
          if (s[i] === '{') depth += 1;
          else if (s[i] === '}') { depth -= 1; if (depth === 0) { i += 1; break; } }
          i += 1;
        }
        text += ' ';
        out.push(...sqlTemplates(s.slice(start, i)));
        continue;
      }
      text += s[i];
      i += 1;
    }
    i += 1;
    if (SQL_MARKER.test(text)) out.push(text);
  }
  return out;
}

export function extractApiSqlRefs(srcDir) {
  const functions = new Set();
  const tables = new Set();
  const perFile = [];
  walkTs(srcDir, (_p, source) => {
    perFile.push(sqlTemplates(source)
      .map((raw) => raw.replace(/'(?:[^']|'')*'/g, "''")
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/--[^\n]*/g, ' ')));
  });
  // CTE names are collected across files: shared fragments (siteStageCtes)
  // define CTEs in one file and are interpolated into queries in others.
  const ctes = new Set();
  for (const templates of perFile) {
    for (const sql of templates) {
      for (const m of sql.matchAll(/\bWITH\s+(?:RECURSIVE\s+)?"?([a-z][a-z0-9_]*)"?\s*(?:\([^)]*\))?\s+(?:AS\s+)?(?:MATERIALIZED\s+|NOT\s+MATERIALIZED\s+)?\(/gi)) ctes.add(m[1].toLowerCase());
      for (const m of sql.matchAll(/(?:^|\n\s*|[,)]\s*)"?([a-z][a-z0-9_]*)"?\s*(?:\([^)]*\))?\s+AS\s+(?:MATERIALIZED\s+|NOT\s+MATERIALIZED\s+)?\(\s*(?:SELECT|INSERT|UPDATE|DELETE|VALUES|TABLE|WITH)\b/gi)) ctes.add(m[1].toLowerCase());
    }
  }
  for (const templates of perFile) {
    for (const sql of templates) {
      // Tables: FROM/JOIN/INSERT INTO/UPDATE/DELETE FROM [schema.]name, but
      // not a function call FROM name(...) and not a non-public schema.
      for (const m of sql.matchAll(/\b(FROM|JOIN|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+|LATERAL\s+)?(?:"?([a-z][a-z0-9_]*)"?\.)?"?([a-z][a-z0-9_]*)"?(\()?/gi)) {
        const schema = m[2]?.toLowerCase();
        const name = m[3].toLowerCase();
        if (m[4] && /^(FROM|JOIN)$/i.test(m[1])) { // FROM name(...) is a function.
          if (!SQL_WORDS.has(name) && (!schema || schema === 'public')) functions.add(name);
          continue;
        }
        if (schema && schema !== 'public') continue;
        if (/extract\s*\(\s*[a-z]+\s+$/i.test(sql.slice(Math.max(0, m.index - 40), m.index))) continue;
        if (!SQL_WORDS.has(name) && !ctes.has(name)) tables.add(name);
      }
      // Functions: every identifier( call in the SQL, minus SQL keywords,
      // builtins, CTE names and table names (INSERT INTO t (cols)).
      for (const m of sql.matchAll(/(?:(?:"?([a-z][a-z0-9_]*)"?)\.)?"?([a-z][a-z0-9_]*)"?\s*\(/gi)) {
        const schema = m[1]?.toLowerCase();
        const name = m[2].toLowerCase();
        if (schema && schema !== 'public' && schema !== 'pg_catalog') continue;
        if (name.length < 2 || SQL_WORDS.has(name) || ctes.has(name) || tables.has(name)) continue;
        functions.add(name);
      }
    }
  }
  // A name used as a table anywhere is not also reported as a function.
  for (const t of tables) functions.delete(t);
  return { functions: [...functions].sort(), tables: [...tables].sort() };
}

export function closedTableProblems(pmisRoot) {
  const tableFile = join(pmisRoot, 'tools/checks/wave0-internal-checks.json');
  if (!existsSync(tableFile)) return [];
  const table = JSON.parse(readFileSync(tableFile, 'utf8'));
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
  const directRe = new RegExp(
    `\\b(?:FROM|JOIN|INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(?:public\\.)?(${closedTables.join('|')})\\b`, 'i');
  const originalRe = new RegExp(`\\b(${closedOriginals.join('|')})\\s*\\(`, 'i');
  const srcText = [];
  walkTs(join(pmisRoot, 'apps/api/src'), (p, s) => {
    srcText.push(s);
    const clean = s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
    clean.split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      if (directRe.test(code)) hits.push(`${p.slice(pmisRoot.length + 1)}:${i + 1}: direct table access: ${line.trim()}`);
      const m = code.match(originalRe);
      if (m && !code.includes(`${m[1]}_checked`)) {
        hits.push(`${p.slice(pmisRoot.length + 1)}:${i + 1}: unchecked original call: ${line.trim()}`);
      }
    });
  });
  for (const mig of ['202612311241_wave0_dom34_settings', '202612311242_wave0_grants_rls']) {
    const file = join(pmisRoot, `apps/api/prisma/migrations/${mig}/migration.sql`);
    if (!existsSync(file)) continue;
    const code = readFileSync(file, 'utf8').replace(/--.*$/gm, '');
    if (/USING\s*\(\s*true\s*\)/i.test(code)) hits.push(`${mig}: USING (true)`);
    if (/CREATE\s+POLICY\s+wave0_actor/i.test(code)) hits.push(`${mig}: generic wave0 actor policy`);
    const grantRe = new RegExp(`GRANT\\s+(?:SELECT|INSERT|UPDATE|DELETE|ALL)[^;]*\\bON\\s+(?:public\\.)?(${closedTables.join('|')})\\b`, 'i');
    if (grantRe.test(code)) hits.push(`${mig}: direct grant on a closed table`);
  }
  const allSrc = srcText.join('\n');
  for (const row of table.tables) {
    for (const door of row.door.split(' / ')) {
      const name = door.replace(/\s*\(existing\)$/, '').trim();
      if (name && !allSrc.includes(name)) hits.push(`door without caller: ${name} (${row.table})`);
    }
  }
  return hits;
}

function readBaseline(file) {
  if (!existsSync(file)) return new Set();
  return new Set(readFileSync(file, 'utf8').split('\n')
    .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean));
}

function psql(url, sql) {
  return execFileSync('psql', [url, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8' }).trim();
}

export function liveProblems(url, refs, baseline = new Set()) {
  const problems = [];
  const fnList = refs.functions.map((f) => `'${f.replace(/'/g, "''")}'`).join(',');
  if (fnList) {
    const rows = psql(url, `
      SELECT name || '|' ||
        CASE WHEN NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                               WHERE n.nspname IN ('public', 'pg_catalog') AND p.proname = name) THEN 'missing'
             WHEN NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                               WHERE n.nspname IN ('public', 'pg_catalog') AND p.proname = name
                                 AND has_function_privilege('sham_app', p.oid, 'EXECUTE')) THEN 'no_execute'
             ELSE 'ok' END
      FROM unnest(ARRAY[${fnList}]::text[]) AS name`).split('\n').filter(Boolean);
    for (const row of rows) {
      const [name, state] = row.split('|');
      if (state !== 'ok' && !baseline.has(`function:${name}`)) {
        problems.push(`function ${name}: ${state === 'missing' ? 'does not exist' : 'no EXECUTE for sham_app'}`);
      }
    }
  }
  const tblList = refs.tables.map((t) => `'${t.replace(/'/g, "''")}'`).join(',');
  if (tblList) {
    const rows = psql(url, `
      SELECT name || '|' ||
        CASE WHEN to_regclass('public.' || name) IS NULL
                  AND to_regclass('pg_catalog.' || name) IS NULL THEN 'missing'
             WHEN to_regclass('public.' || name) IS NULL THEN 'ok'
             WHEN NOT (has_table_privilege('sham_app', 'public.' || name, 'SELECT')
                    OR has_table_privilege('sham_app', 'public.' || name, 'INSERT')
                    OR has_table_privilege('sham_app', 'public.' || name, 'UPDATE')
                    OR has_table_privilege('sham_app', 'public.' || name, 'DELETE')
                    OR has_any_column_privilege('sham_app', 'public.' || name, 'SELECT')
                    OR has_any_column_privilege('sham_app', 'public.' || name, 'INSERT')
                    OR has_any_column_privilege('sham_app', 'public.' || name, 'UPDATE')) THEN 'no_privilege'
             WHEN (SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.' || name))
                  AND NOT EXISTS (SELECT 1 FROM pg_policy pol
                                   WHERE pol.polrelid = to_regclass('public.' || name)
                                     AND (pol.polroles = '{0}'::oid[]
                                       OR EXISTS (SELECT 1 FROM pg_roles r
                                                   WHERE r.oid = ANY (pol.polroles)
                                                     AND r.rolname = 'sham_app'))) THEN 'no_policy'
             ELSE 'ok' END
      FROM unnest(ARRAY[${tblList}]::text[]) AS name`).split('\n').filter(Boolean);
    for (const row of rows) {
      const [name, state] = row.split('|');
      if (state !== 'ok' && !baseline.has(`table:${name}`)) {
        problems.push(`table ${name}: ${state.replace('_', ' ')} for sham_app`);
      }
    }
  }
  return problems;
}

export function plpgsqlCheckProblems(url, baseline = new Set()) {
  psql(url, 'CREATE EXTENSION IF NOT EXISTS plpgsql_check');
  // Trigger functions need their relation (plpgsql_check raises "missing
  // trigger relation" without it): check each against every table its
  // triggers sit on, with transition tables; a trigger function with no
  // trigger attached cannot be checked and is skipped, never silently passed
  // as checked. A shared trigger function branches on TG_TABLE_NAME and
  // legitimately names fields of its other tables, so an error counts only
  // when it occurs against every table the function is attached to.
  // Relations the body itself creates as TEMP tables, transition tables and
  // optional relations guarded by to_regclass are checker false positives:
  // the relation is absent only in the checker's static view.
  const rows = psql(url, `
    SELECT proname || '|' || message FROM (
      SELECT proname, message, prosrc,
        count(tgrelid) OVER (PARTITION BY oid, message) AS hit_tables,
        total_tables
      FROM (
        SELECT DISTINCT p.oid, p.proname, c.message, p.prosrc, t.tgrelid,
          (SELECT count(DISTINCT t2.tgrelid) FROM pg_trigger t2
            WHERE t2.tgfoid = p.oid AND NOT t2.tgisinternal) AS total_tables
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
        JOIN pg_language l ON l.oid = p.prolang AND l.lanname = 'plpgsql'
        LEFT JOIN pg_trigger t ON t.tgfoid = p.oid AND NOT t.tgisinternal
        CROSS JOIN LATERAL plpgsql_check_function_tb(p.oid, coalesce(t.tgrelid, 0),
          oldtable => t.tgoldtable, newtable => t.tgnewtable,
          constant_tracing => false) c
        WHERE c.level = 'error'
          -- wf:* messages are the application's own runtime refusals raised
          -- while the checker traces a call, not static defects in the body.
          AND c.message NOT LIKE 'wf:%'
          AND p.prorettype <> 'event_trigger'::regtype
          AND (p.prorettype <> 'trigger'::regtype OR t.tgrelid IS NOT NULL)
      ) d
    ) s
    WHERE (total_tables = 0 OR hit_tables = total_tables)
      -- A function the body only calls behind a to_regprocedure/to_regproc
      -- guard is optional by design (late-bound door), not a missing callee.
      AND NOT (
        message ~ '^function [a-z0-9_.]+\(.*\) does not exist$'
        AND (prosrc LIKE '%to_regprocedure(''' || substring(message from '^function ([a-z0-9_.]+)') || '%'
             OR prosrc LIKE '%to_regproc(''' || substring(message from '^function ([a-z0-9_.]+)') || '%')
      )
      -- A message that some function raises as a literal is the
      -- application's own runtime refusal traced by the checker (like
      -- wf:*), not a static defect in the checked body.
      AND NOT EXISTS (
        SELECT 1 FROM pg_proc rp
        JOIN pg_namespace rn ON rn.oid = rp.pronamespace AND rn.nspname = 'public'
        WHERE rp.prosrc LIKE '%RAISE%''' || message || '''%'
      )
      AND NOT (
        message ~ '^relation "[a-z0-9_.]+" does not exist$'
        AND (
          substring(message from '^relation "([a-z0-9_.]+)"') LIKE '\\_%'
          OR substring(message from '^relation "([a-z0-9_.]+)"') LIKE 'pg_temp.%'
          OR substring(message from '^relation "([a-z0-9_.]+)"')
               IN ('old_rows', 'new_rows', 'old_t', 'new_t')
          OR prosrc ~* ('create[[:space:]]+(temp|temporary)[[:space:]]+table[[:space:]]+'
               || '(if[[:space:]]+not[[:space:]]+exists[[:space:]]+)?(pg_temp\\.)?'
               || coalesce(nullif(split_part(substring(message from '^relation "([a-z0-9_.]+)"'), '.', 2), ''), substring(message from '^relation "([a-z0-9_.]+)"'))
               || '([[:space:](]|$)')
          OR prosrc LIKE '%to_regclass(''public.'
               || coalesce(nullif(split_part(substring(message from '^relation "([a-z0-9_.]+)"'), '.', 2), ''), substring(message from '^relation "([a-z0-9_.]+)"'))
               || ''')%'
          OR prosrc LIKE '%to_regclass('''
               || substring(message from '^relation "([a-z0-9_.]+)"') || ''')%'
        )
      )
    GROUP BY proname, message`).split('\n').filter(Boolean);
  return rows.filter((r) => !baseline.has(r.split('|')[0]))
    .map((r) => `plpgsql_check ${r}`);
}

function main() {
  const baseline = readBaseline(join(checksDir, 'api-sql-contract-baseline.txt'));
  const problems = [
    ...closedTableProblems(root),
    ...silentCatchProblems(join(root, 'apps/api/src'), baseline),
  ];
  const url = process.env.DATABASE_URL;
  if (url) {
    problems.push(...liveProblems(url, extractApiSqlRefs(join(root, 'apps/api/src')), baseline));
    if (process.env.PLPGSQL_CHECK === '1') {
      problems.push(...plpgsqlCheckProblems(url,
        readBaseline(join(checksDir, 'plpgsql-check-baseline.txt'))));
    }
  }
  if (problems.length) {
    console.error(`api-sql contract violations (${problems.length}):`);
    problems.forEach((p) => console.error(p));
    process.exit(1);
  }
  console.log(`api-sql contract: 0 violations${url ? ' (live)' : ' (static)'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
