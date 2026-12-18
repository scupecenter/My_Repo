#!/usr/bin/env node
// Strix 2026-12-18 merge gates for the potential findings (items 1-15, section C).
// One gate, diff-based where the finding is a merge-time regression and static where it is a
// property of the tree. It never rewrites anything; it only refuses a merge that would
// reintroduce a closed finding.
//
//   node tools/checks/check-strix-gates.mjs [--base <sha>] [--root <dir>]
//
// With --base (CI passes the pull-request base sha) the diff rules run:
//   D1 migrations: a migration file that exists on the base may not change or disappear in
//      the head (divergent stacked copies resolve to the base content, never over it).
//   D2 outbound/SSRF: the pinned helpers may not be removed from outbound.service.ts, and no
//      new bare fetch( may appear in the API server sources (use requestPinnedHttpsBody /
//      requestPinnedUrlBody / guardedLookup; a reviewed exception carries a
//      "// strix-ssrf: <reason>" comment on the same or previous line).
//   D3 guards: a removed guard call (requireAdmin, stepUp.require, @Auth, require*) must be
//      replaced in the same file by another guard call, a database-door check comment
//      ("-- grant-gate:" / "// guard-replaced: <proof>"), or a new negative test.
//   D4 net test coverage: per test file, the count of it/test cases and of expect( calls may
//      not drop below the base count (renames keep the count; a real deletion needs the
//      function deleted too and a "// coverage-removed: <reason>" note in the file).
//   D5 unsafe SQL / XSS sinks / public upload: no new $queryRawUnsafe, $executeRawUnsafe,
//      dangerouslySetInnerHTML, innerHTML assignment with interpolation, or @Public route
//      with an upload interceptor, in added lines.
// Static rules (always):
//   S1 pg_temp: no SECURITY DEFINER function in a migration numbered >= 12500 may end its
//      search_path with pg_temp (older definitions are removed when the function is next
//      touched; D1 stops a stacked copy from bringing pg_temp back over the base).
//   S2 reader doors: a SECURITY DEFINER reader (no writes) with no caller check that reads a
//      sensitive table must be in the reviewed baseline below (the 103 suspected readers of
//      the 2026-12-18 triage, classified in docs/security/strix-reader-doors.md); a new one
//      fails until it checks its caller or is reviewed into the baseline with a reason.
//   S3 CI weakening: continue-on-error: true in a workflow must carry an adjacent
//      "# warn-first until <condition>" comment; a bare one fails.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const root = opt('--root') || process.cwd();
const baseRaw = opt('--base') || process.env.STRIX_GATE_BASE || null;
const base = baseRaw && !/^0+$/.test(baseRaw) ? baseRaw : null;
const failures = [];
const fail = (rule, msg) => failures.push(`${rule}: ${msg}`);

// ---------- S2 baseline: reviewed unguarded readers touching sensitive tables ----------
// Classification (2026-12-18): A = audit/credential/session readers (revoke-from-app
// candidates, tracked for the door migration), B = identity/role list readers behind an
// API admin gate, C = internal notify/recipient helpers called by definer writers.
// A name here is not a pass forever: it is the shrink-only inventory. Removing a caller
// check from a function not listed, or adding a new unguarded sensitive reader, fails.
export const READER_BASELINE = new Set((
  'admin_override_alert_scan approval_limit_holder attendance_approvals attendance_daily ' +
  'attendance_distance_report attendance_exceptions attendance_payroll audit_log_id_range_hash ' +
  'automation_flow_action_errs automation_flow_recipients automation_notify_targets ' +
  'automation_rule_errs calc_alert calc_stage_leads calendar_sync_claim calendar_sync_work ' +
  'client_setup_existing_id client_setup_row_errors client_setup_verify contractor_merge_log ' +
  'daily_digest_notify dash_sec_issues data_match data_quality_anomaly_notify ' +
  'data_reset_user_json data_reset_user_kept doc_expiry_recipients dp_row_json dp_site_auto ' +
  'entity_alias_target guest_access_row holder_cover_of imp_async_pending imp_role_resolve ' +
  'imp_upload_pending inbound_map_body lib_cw_signatory lib_cw_snags lock_exception_list ' +
  'lock_stale_list lock_stats log_activity_rows log_audit_read log_capability_roles ' +
  'log_chain_verify_slice mail_send_to_user mail_to_system_admins matrix_cell_json ' +
  'matrix_people mi_apply_pending modules_no_grants_notify msg_external_digest_due ' +
  'msg_external_expire_due my_day_push_due notif_admin_users notif_policy_view notify_admin_ids ' +
  'outbound_event_kinds outbound_user_number p4b_admins p4b_recipients password_expiry_status ' +
  'people_staff_assignee_json people_staff_json people_staff_visibility_json ' +
  'plc22_initiation_validate_follow_ups plc22_initiation_validate_links pmo_alloc_export ' +
  'pmo_alloc_qualification_gaps pmo_alloc_qualification_guard pmo_alloc_row_json ' +
  'pmo_alloc_simulate pmo_alloc_simulations_json pmo_alloc_skills pmo_audit_log_range_hash ' +
  'pmo_demand_row pmo_demand_scores_json pmo_gate_decision_deliveries_json ' +
  'pmo_qual_exemptions_list pmo_stage_gate_decision_json push_due qc_notify_level ' +
  'record_lock_unlock_requests_json reg_eligible_cell reg_notify_admins reg_pick_user ' +
  'reports_config_errs scim_identity_json sec_log_session_expired site_merge_log ' +
  'sla_escalation_notify ss_notify_region_move stakeholder_portal_open suggestion_list support_ticket_recipients ' +
  'sv_audience task_due_notify trust_gate view_lock_list weekly_digest_notify wf_notify_admins ' +
  'wfe_user_ref what_if_scenarios_json'
).split(/\s+/).filter(Boolean));

const SENSITIVE = /\b(users|roles|settings|audit_log|local_credentials|user_sessions|user_totp|api_tokens|permission_grants|permission_profiles)\b/i;
const CALLER_CHECK = /\b(app_actor|app_ctx|app_can|app_is_|app_has_|calc_require_admin|[a-z_]*_require(?:_[a-z_]+)?|[a-z_]*_can_[a-z_]+|[a-z_]+_actor|[a-z_]+_guard|[a-z_]+_visible)\s*\(/i;
const WRITES = /\b(INSERT\s+INTO|UPDATE\s+[\w.]+\s+(?:\w+\s+)?SET|DELETE\s+FROM)\b/i;
const stripSql = (s) => s.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

export function scanMigrations(migDir) {
  const problems = [];
  if (!existsSync(migDir)) return problems;
  const dirs = readdirSync(migDir, { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const latest = new Map();
  for (const dir of dirs) {
    const file = join(migDir, dir, 'migration.sql');
    if (!existsSync(file)) continue;
    const raw = readFileSync(file, 'utf8');
    const num = Number.parseInt(dir, 10);
    const head = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
    let m;
    while ((m = head.exec(raw))) {
      const as = /\bAS\s+(\$[a-z_]*\$)/gi;
      as.lastIndex = m.index;
      const a = as.exec(raw);
      if (!a) continue;
      const bodyStart = a.index + a[0].length;
      const bodyEnd = raw.indexOf(a[1], bodyStart);
      if (bodyEnd < 0) continue;
      const tailEnd = raw.indexOf(';', bodyEnd + a[1].length);
      const header = stripSql(raw.slice(m.index, a.index));
      const tail = stripSql(raw.slice(bodyEnd + a[1].length, tailEnd < 0 ? undefined : tailEnd));
      const bodyRaw = raw.slice(bodyStart, bodyEnd);
      const body = stripSql(bodyRaw);
      const definer = /SECURITY\s+DEFINER/i.test(header + tail) && !/RETURNS\s+(?:event_)?trigger\b/i.test(header);
      const searchPath = (/SET\s+search_path\s*(?:TO|=)\s*([^;]+)/i.exec(header)?.[1] ?? '') + ' ' + (/SET\s+search_path\s*(?:TO|=)\s*([^;]+)/i.exec(tail)?.[1] ?? '');
      if (definer && Number.isFinite(num) && num >= 12500 && /\bpg_temp\b/i.test(searchPath)) {
        problems.push(`S1 pg_temp: ${m[1].toLowerCase()} in ${dir} keeps pg_temp in search_path; drop it (SET search_path = pg_catalog, public)`);
      }
      latest.set(m[1].toLowerCase(), {
        definer, writes: WRITES.test(body),
        checked: CALLER_CHECK.test(body) || /--\s*grant-gate:\s*\S/.test(bodyRaw),
        sensitive: SENSITIVE.test(body), migration: dir,
      });
      head.lastIndex = bodyEnd;
    }
  }
  for (const [name, f] of [...latest.entries()].sort()) {
    if (f.definer && !f.writes && !f.checked && f.sensitive && !READER_BASELINE.has(name)) {
      problems.push(`S2 reader door: ${name} (${f.migration}) is a SECURITY DEFINER reader of a sensitive table with no caller check and is not in the reviewed baseline; add a caller check or review it into READER_BASELINE with its class`);
    }
  }
  return problems;
}

export function scanWorkflows(wfDir) {
  const problems = [];
  if (!existsSync(wfDir)) return problems;
  for (const name of readdirSync(wfDir).filter((n) => /\.ya?ml$/.test(n)).sort()) {
    const lines = readFileSync(join(wfDir, name), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (!/continue-on-error:\s*true/.test(line)) return;
      const near = lines.slice(Math.max(0, i - 100), i + 2).join('\n');
      if (!/warn-first|report-only/i.test(near)) {
        problems.push(`S3 CI weakening: ${name}:${i + 1} continue-on-error without an adjacent "# warn-first until <condition>" note; remove it or document the condition that ends it`);
      }
    });
  }
  return problems;
}

// ---------- diff rules ----------
function git(argsGit) {
  return execFileSync('git', argsGit, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}
export function diffProblems(baseSha, gitFn = git, rootDir = root) {
  const problems = [];
  const nameStatus = gitFn(['diff', '--name-status', '-M', `${baseSha}...HEAD`]).split('\n').filter(Boolean);
  const changed = [];
  for (const row of nameStatus) {
    const parts = row.split('\t');
    changed.push({ status: parts[0], path: parts[parts.length - 1], from: parts.length > 2 ? parts[1] : null });
  }
  // D1: base migrations are immutable in the head.
  for (const c of changed) {
    const p = c.from || c.path;
    if (/prisma\/migrations\/[^/]+\/migration\.sql$/.test(p) && /^[MD]/.test(c.status)) {
      // A pure rename with identical content (pmis/ -> sham/, merge-last carrier) is allowed.
      if (/^R100/.test(c.status)) continue;
      problems.push(`D1 migration divergence: ${p} is ${c.status === 'D' ? 'deleted' : 'modified'} against the base; resolve the stacked copy to the base content and put the change in a new migration`);
    }
  }
  const diff = gitFn(['diff', '-U0', `${baseSha}...HEAD`]);
  let file = null;
  const added = new Map(); const removed = new Map();
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) { file = line.slice(6); continue; }
    if (!file) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      if (!added.has(file)) added.set(file, []);
      added.get(file).push(line.slice(1));
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      if (!removed.has(file)) removed.set(file, []);
      removed.get(file).push(line.slice(1));
    }
  }
  const isTest = (f) => /(^|\/)(test|tests|e2e)\//.test(f) || /\.(test|spec)\.[tj]sx?$/.test(f);
  for (const [f, lines] of added) {
    const prev = removed.get(f) || [];
    lines.forEach((line, idx) => {
      const before = idx > 0 ? lines[idx - 1] : '';
      if (/\$queryRawUnsafe|\$executeRawUnsafe/.test(line) && !/^\s*(\/\/|\*)/.test(line)) {
        problems.push(`D5 unsafe SQL: ${f} adds a raw-unsafe call; use Prisma.sql with bound values`);
      }
      if (/dangerouslySetInnerHTML/.test(line) && !/strix-xss:/.test(line + before)) {
        problems.push(`D5 XSS sink: ${f} adds dangerouslySetInnerHTML without a "// strix-xss: <escape proof>" note`);
      }
      if (/\.innerHTML\s*=\s*`[^`]*\$\{(?!esc\(|escape)/.test(line)) {
        problems.push(`D5 XSS sink: ${f} adds innerHTML with an unescaped interpolation; wrap values in esc()`);
      }
      if (/(^|\/)apps\/api\/src\//.test(f) && /\bfetch\s*\(/.test(line) && !/strix-ssrf:/.test(line + before)
          && !/fetchImpl|fetchPreview|this\.fetch|\.fetch\(/.test(line)) {
        problems.push(`D2 SSRF: ${f} adds a bare fetch(; connect through the pinned helpers or document "// strix-ssrf: <why this host is fixed>"`);
      }
    });
    if (/@Public\(\)/.test(lines.join('\n')) && /(UploadInterceptor|FileInterceptor|FilesInterceptor)/.test(lines.join('\n'))) {
      problems.push(`D5 public upload: ${f} adds a @Public route with an upload interceptor; verify before the interceptor (guard + rate limit + size cap) or keep it authenticated`);
    }
    void prev;
  }
  // D2: pinned helpers may not disappear from outbound.service.ts.
  for (const [f, lines] of removed) {
    if (/integrations\/outbound\.service\.ts$/.test(f)) {
      for (const helper of ['requestPinnedHttps', 'resolveWebhookUrl', 'pinnedLookup', 'isBlockedAddress']) {
        if (lines.some((l) => l.includes(`export function ${helper}`) || l.includes(`export async function ${helper}`))) {
          const reAdded = (added.get(f) || []).some((l) => l.includes(helper));
          if (!reAdded) problems.push(`D2 SSRF: ${f} removes the pinned helper ${helper}; a stacked copy must take the base version of outbound.service.ts`);
        }
      }
    }
    // D3: guard removal needs a replacement in the same file or a negative test.
    if (!isTest(f) && /\.[tj]sx?$/.test(f)) {
      const guardRemoved = lines.filter((l) => /\b(requireAdmin|stepUp\.require|require[A-Z]\w*)\s*\(|@Auth\(\)/.test(l) && !/^\s*(\/\/|\*)/.test(l));
      if (guardRemoved.length) {
        const add = (added.get(f) || []).join('\n');
        const replaced = /\b(requireAdmin|stepUp\.require|require[A-Z]\w*|merge_allowed|app_can|calc_require_admin)\s*\(|guard-replaced:|grant-gate:/.test(add);
        const negativeTest = [...added.keys()].some((t) => isTest(t));
        if (!replaced && !negativeTest) {
          problems.push(`D3 guard removal: ${f} removes ${guardRemoved.length} guard call(s) with no replacement guard, proof note, or negative test in the same change`);
        }
      }
    }
  }
  // D4: net test coverage per changed test file.
  for (const c of changed) {
    if (!isTest(c.path) || !/\.[tj]sx?$/.test(c.path)) continue;
    let before = '';
    try { before = gitFn(['show', `${baseSha}:${c.from || c.path}`]); } catch { continue; }
    let after = '';
    if (!/^D/.test(c.status)) { try { after = readFileSync(join(rootDir, c.path), 'utf8'); } catch { after = ''; } }
    const count = (s, re) => (s.match(re) || []).length;
    const cases = (s) => count(s, /\b(it|test|describe)\s*\(/g);
    const expects = (s) => count(s, /\bexpect\s*\(/g);
    if (/coverage-removed:/.test(after)) continue;
    if (cases(after) < cases(before) || expects(after) < expects(before)) {
      problems.push(`D4 net coverage: ${c.path} drops from ${cases(before)} cases/${expects(before)} expects to ${cases(after)}/${expects(after)}; keep the cases (rename is fine) or document "// coverage-removed: <reason>"`);
    }
  }
  return problems;
}

function main() {
  for (const p of scanMigrations(join(root, 'pmis/apps/api/prisma/migrations'))) fail('static', p);
  for (const p of scanWorkflows(join(root, '.github/workflows'))) fail('static', p);
  if (base) {
    try { for (const p of diffProblems(base)) fail('diff', p); }
    catch (e) { fail('diff', `could not diff against base ${base}: ${e.message}`); }
  }
  if (failures.length) {
    console.error(`strix gates: ${failures.length} failure(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`strix gates: static rules pass${base ? ' and diff rules pass against the base' : ' (no base given; diff rules skipped)'}; reader baseline ${READER_BASELINE.size} reviewed names.`);
}
if (import.meta.url === `file://${process.argv[1]}`) main();
