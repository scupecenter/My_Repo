#!/usr/bin/env node
// Merge gates and wave planning (architectural audit 2026-12-21, items 1-6).
//
// Why this exists, measured live on 2026-12-21: unmerged carriers outnumber
// merged ones about 1.6x, about 1624 of 2316 open carriers conflict, and 781
// carriers are stacked on another carrier branch (depth up to 51) while CI
// only ran for pull requests whose base is main - so a stacked carrier could
// be built on an unchecked ancestor. The same few generated files (HANDOVER,
// translations, openapi, schema, architecture maps, the migration registry)
// are edited by almost every carrier and manufacture most conflicts, and
// migration numbers were claimed by hand in a hot registry file.
//
// This tool is the one place that knows:
//   1. the merge-wave order (ancestors first, ready carriers first, the
//      pmis/ -> sham/ rename carrier #3497 absolutely last and alone);
//   2. which files are hot/generated, from which single source, regenerated
//      by which command - a conflict in only those files is resolved by
//      regeneration at merge time, never by hand-merging generated text;
//   3. the ancestor chain of a stacked carrier, so CI can refuse to build on
//      an ancestor whose exact head has no green required checks;
//   4. migration-number collisions across carriers and the next free number,
//      so reservation is automatic instead of a hand claim in a hot file;
//   5. the exact-head gate: a required check passes only when it completed
//      with success on this exact head - cancelled, pending, failed, missing
//      or green-on-an-old-head all block (a cancellation never hides a failure).
//
// Pure functions are exported for merge-gates.test.mjs. CLI modes:
//   node pmis/tools/checks/merge-gates.mjs waves-live [--size 25]
//   node pmis/tools/checks/merge-gates.mjs ancestors-live --pr <n>
//   node pmis/tools/checks/merge-gates.mjs allocate-migration [--guard] [--live]
//   node pmis/tools/checks/merge-gates.mjs collisions-live --pr <n>
//   node pmis/tools/checks/merge-gates.mjs hot --files a,b,c
// Live modes read GITHUB_TOKEN/GH_TOKEN when present and stop on 403/429.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The rename carrier merges absolutely last, after every carrier still editing inside pmis/. */
export const MERGE_LAST = 3497;

/**
 * Hot/generated files: one source of truth each, regenerated - never
 * hand-merged. A carrier should not carry edits to these unless it changes
 * the source; at merge time they are regenerated from the merged source and
 * the drift check (.github/workflows/merge-gates.yml) blocks any mismatch.
 */
export const HOT_FILES = [
  { path: 'pmis/HANDOVER.md', source: 'changelog fragments in pmis/docs/changelog-fragments/', generator: 'regenerate from fragments at merge; carriers add a fragment, not HANDOVER edits' },
  { path: 'pmis/apps/web/src/i18n/ar.json', source: 'translation keys in web source', generator: 'merge keys from source at merge; carriers add only their own keys' },
  { path: 'pmis/apps/web/src/i18n/en.json', source: 'translation keys in web source', generator: 'merge keys from source at merge; carriers add only their own keys' },
  { path: 'pmis/contracts/openapi.yaml', source: 'API controllers and schemas', generator: 'regenerate the contract from the API at merge; spectral lint blocks drift' },
  { path: 'pmis/apps/api/prisma/schema.prisma', source: 'migrations in pmis/apps/api/prisma/migrations/', generator: 'prisma db pull from the migrated database at merge' },
  { path: 'pmis/apps/web/src/api/schema.d.ts', source: 'pmis/contracts/openapi.yaml', generator: 'regenerate web API types from openapi.yaml at merge' },
  { path: 'pmis/docs/reference/migration-reservations.md', source: 'migration directories + allocate-migration', generator: 'node pmis/tools/checks/merge-gates.mjs allocate-migration' },
  { path: 'pmis/docs/architecture/full-system.md', source: 'pmis/docs/architecture/full-system.components.json', generator: 'node pmis/tools/quality/architecture/generate-diagrams.mjs' },
  { path: 'pmis/docs/architecture/merged-system.md', source: 'pmis/docs/architecture/c4/diagrams/workspace.json', generator: 'node pmis/tools/quality/architecture/generate-diagrams.mjs' },
  { path: 'pmis/docs/reference/relations-map.md', source: 'migrations (foreign keys)', generator: 'node pmis/tools/quality/architecture/generate-diagrams.mjs' },
  { path: 'ARCHITECTURE.md', source: 'C4 model in pmis/docs/architecture/c4/', generator: 'regenerate from the C4 export at merge; drift check blocks mismatch' },
  { path: 'pmis/tools/quality/ratchet-baseline.json', source: 'quality tools measured on main', generator: 're-measure on merged main; baselines only shrink' },
  { path: 'pmis/tools/quality/structurizr/inventory.json', source: 'C4 model in pmis/docs/architecture/c4/', generator: 'regenerate from the C4 export at merge' },
];
const HOT_SET = new Set(HOT_FILES.map((h) => h.path));
export const isHotFile = (p) => HOT_SET.has(p);

/** A conflict in only hot files is resolved by regeneration; code conflicts need a human restack of the affected carrier only. */
export function classifyConflict(files) {
  const hot = files.filter(isHotFile);
  const code = files.filter((f) => !isHotFile(f));
  const kind = code.length === 0 ? 'hot-only' : hot.length === 0 ? 'code' : 'mixed';
  return { kind, regenerate: hot, restack: code };
}

/** Root-first ancestor chain of a stacked carrier; a cycle is reported, never looped on. */
export function ancestorChain(pr, prs) {
  const byHead = new Map(prs.map((p) => [p.headRef, p]));
  const chain = [pr];
  const seen = new Set([pr.number]);
  let cur = pr;
  while (cur.baseRef !== 'main') {
    const parent = byHead.get(cur.baseRef);
    if (!parent) break;
    if (seen.has(parent.number)) return { chain: chain.reverse(), depth: chain.length - 1, cycle: true };
    seen.add(parent.number);
    chain.push(parent);
    cur = parent;
  }
  chain.reverse();
  return { chain, depth: chain.length - 1, cycle: false };
}

const readyRank = (p) => {
  if ((p.labels || []).includes('priority')) return 0;
  if (p.mergeable && p.checks === 'success') return 1;
  if (p.mergeable) return 2;
  return 3;
};

/**
 * Merge waves: topological by ancestor chain (a descendant never jumps a
 * required ancestor), ready carriers first inside that constraint, important
 * (priority-labelled) carriers first, #3497 absolutely last and alone.
 * Merging itself stays sequential, one carrier at a time, each on its exact
 * green head; a wave is only the order of checking/preparation.
 */
export function planWaves(prs, { size = 25 } = {}) {
  const last = prs.filter((p) => p.number === MERGE_LAST);
  const rest = prs.filter((p) => p.number !== MERGE_LAST);
  const byHead = new Map(rest.map((p) => [p.headRef, p]));
  const done = new Set();
  const order = [];
  // Kahn topological order with a priority queue: a carrier becomes available
  // only when its ancestor is placed, and among available carriers the
  // readiest goes first - a green descendant never pulls a failing ancestor
  // ahead of a green independent carrier, and never jumps its ancestor.
  const pending = new Set(rest);
  while (pending.size) {
    const available = [...pending].filter((p) => {
      const parent = p.baseRef !== 'main' ? byHead.get(p.baseRef) : null;
      return !parent || done.has(parent.number);
    });
    const pool = available.length ? available : [...pending]; // cycle: break by rank, ancestors-live reports it
    pool.sort((a, b) => readyRank(a) - readyRank(b) || a.number - b.number);
    const next = pool[0];
    pending.delete(next);
    done.add(next.number);
    order.push(next.number);
  }
  const waves = [];
  for (let i = 0; i < order.length; i += size) waves.push(order.slice(i, i + size));
  if (last.length) waves.push([MERGE_LAST]);
  return waves;
}

/** Migration numbers claimed by a file list (prisma dir and db/sql mirror count once). */
export function migrationNumbersIn(files) {
  const nums = new Set();
  for (const f of files) {
    const m = f.match(/prisma\/migrations\/(\d{4,6})_[^/]+\/migration\.sql$/)
      || f.match(/db\/sql\/(\d{3,6})_[^/]+\.sql$/);
    if (m) nums.add(Number(m[1]));
  }
  return [...nums].sort((a, b) => a - b);
}

/** The same migration number claimed by two open carriers is a collision that blocks both until one renumbers. */
export function migrationCollisions(carriers) {
  const byNum = new Map();
  for (const c of carriers) {
    for (const n of migrationNumbersIn(c.files || [])) {
      if (!byNum.has(n)) byNum.set(n, []);
      byNum.get(n).push(c.number);
    }
  }
  return [...byNum.entries()]
    .filter(([, cs]) => cs.length > 1)
    .map(([number, carriers]) => ({ number, carriers: carriers.sort((a, b) => a - b) }))
    .sort((a, b) => a.number - b.number);
}

/** Guard migrations (late-bound foreign keys and registry guards) live at 99900+. */
export const GUARD_FLOOR = 99900;

/**
 * Automatic reservation: one above the highest number anybody uses, reserves
 * or contests - never a low gap. Migrations apply in lexicographic name
 * order, so handing out an old gap (9600 while 12611 is taken) would replay
 * the new migration before the objects it builds on. Normal numbers stay
 * below the guard range and guard numbers stay inside it, so neither
 * allocation can steal the other's range.
 */
export function nextFreeMigration({ used = [], reserved = [], contested = [], floor = 9600 } = {}) {
  const taken = new Set([...used, ...reserved, ...contested]);
  const inRange = [...taken].filter((n) => (floor >= GUARD_FLOOR ? n >= GUARD_FLOOR : n < GUARD_FLOOR));
  let n = Math.max(floor, ...inRange.map((x) => x + 1));
  while (taken.has(n)) n++;
  return n;
}

/** Migration claims (number + name) in a file list; prisma dir and mirror count once. */
export function migrationClaimsIn(files) {
  const claims = new Map();
  for (const f of files) {
    const m = f.match(/prisma\/migrations\/(\d{4,6})_([^/]+)\/migration\.sql$/)
      || f.match(/db\/sql\/(\d{3,6})_([^/]+)\.sql$/);
    if (m) claims.set(`${Number(m[1])}_${m[2]}`, { number: Number(m[1]), name: m[2] });
  }
  return [...claims.values()].sort((a, b) => a.number - b.number || a.name.localeCompare(b.name));
}

/** Registry rows (number -> migration name) from migration-reservations.md text. */
export function parseRegistry(text) {
  const rows = new Map();
  for (const line of String(text).split('\n')) {
    const m = line.match(/^\|\s*(\d{4,6})\s*\|\s*([a-z0-9_-]+)\s*\|/);
    if (m && !rows.has(Number(m[1]))) rows.set(Number(m[1]), m[2]);
  }
  return rows;
}

/**
 * Blocking collision check for one carrier against main: a claimed number
 * already on main, or reserved in main's registry, for a different migration
 * name blocks the carrier until it renumbers. The same number+name (already
 * merged, re-unioned) is not a collision, and a historical duplicate on main
 * (9669, 9943) blocks only a third, different claimant. With strict branch
 * protection the carrier must be up to date with main before merging, so
 * this check sees the winning claim and the loser can never merge over it:
 * first merged row wins the number.
 */
export function claimConflicts(claims, { mainClaims = [], registry = new Map() } = {}) {
  const conflicts = [];
  for (const claim of claims) {
    const onMain = mainClaims.filter((c) => c.number === claim.number).map((c) => c.name);
    if (onMain.length && !onMain.includes(claim.name))
      conflicts.push({ number: claim.number, claim: claim.name, holder: onMain.join(', '), where: 'main' });
    const reserved = registry.get(claim.number);
    if (reserved && reserved !== claim.name)
      conflicts.push({ number: claim.number, claim: claim.name, holder: reserved, where: 'registry' });
  }
  return conflicts;
}

/**
 * Exact-head gate. `checks` are check-runs for one head; a required context
 * passes only on completed+success for this exact headSha. Cancelled is a
 * blocker, never a pass: cancelling a run must not hide a failure.
 */
export function exactHeadGate({ headSha, checks, required }) {
  const blockers = [];
  for (const name of required) {
    const c = checks.filter((x) => x.name === name && x.headSha === headSha).at(-1);
    if (!c) { blockers.push(`${name}: missing`); continue; }
    if (c.status !== 'completed') { blockers.push(`${name}: ${c.status}`); continue; }
    if (c.conclusion !== 'success') blockers.push(`${name}: ${c.conclusion}`);
  }
  return { pass: blockers.length === 0, blockers };
}

// ---------- live modes (GitHub API, read-only) ----------
const REPO = process.env.GITHUB_REPOSITORY || 'scupecenter/My_Repo';
async function gh(path) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    headers: { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status === 403 || res.status === 429) {
    console.error(`GitHub rate limit / forbidden (HTTP ${res.status}) - stopping, no retry`);
    process.exit(2);
  }
  if (!res.ok) throw new Error(`GitHub ${path}: HTTP ${res.status}`);
  return res.json();
}
async function openPrs() {
  const out = [];
  for (let page = 1; ; page++) {
    const rows = await gh(`/pulls?state=open&per_page=100&page=${page}`);
    for (const r of rows) out.push({
      number: r.number, baseRef: r.base.ref, headRef: r.head.ref, headSha: r.head.sha,
      mergeable: null, checks: 'unknown', labels: (r.labels || []).map((l) => l.name),
      title: r.title, draft: r.draft,
    });
    if (rows.length < 100) break;
  }
  return out;
}

async function wavesLive(size) {
  const prs = await openPrs();
  const stacked = prs.filter((p) => p.baseRef !== 'main');
  const waves = planWaves(prs, { size });
  console.log(`open carriers: ${prs.length}; stacked on another carrier: ${stacked.length}; waves of ${size}: ${waves.length}`);
  waves.slice(0, 10).forEach((w, i) => console.log(`wave ${i + 1}: ${w.join(' ')}`));
  if (waves.length > 10) console.log(`... ${waves.length - 10} more waves; #${MERGE_LAST} is last and alone`);
}

async function ancestorsLive(number) {
  // Walk base refs one carrier at a time (head-branch lookup), never listing
  // every open carrier: the chain is what matters, not the whole backlog.
  const owner = REPO.split('/')[0];
  const chain = [];
  const seen = new Set();
  let cur = await gh(`/pulls/${number}`);
  for (;;) {
    if (seen.has(cur.number)) { console.error('ancestor cycle detected - restack to break it'); process.exit(1); }
    seen.add(cur.number);
    chain.unshift({ number: cur.number, headSha: cur.head.sha, baseRef: cur.base.ref });
    if (cur.base.ref === 'main') break;
    const parents = await gh(`/pulls?state=open&head=${owner}:${encodeURIComponent(cur.base.ref)}`);
    if (!parents.length) {
      console.error(`#${cur.number} stacks on ${cur.base.ref}, which has no open carrier - restack onto main or its live ancestor`);
      process.exit(1);
    }
    cur = parents[0];
  }
  console.log(`#${number} ancestor chain (depth ${chain.length - 1}): ${chain.map((c) => `#${c.number}`).join(' -> ')}`);
  // Every ancestor must have CI on its exact head; building on an unchecked
  // ancestor is what let 781 stacked carriers drift without any check.
  let fail = 0;
  for (const a of chain.slice(0, -1)) {
    const runs = await gh(`/commits/${a.headSha}/check-runs?per_page=100`);
    const total = runs.total_count || 0;
    const bad = (runs.check_runs || []).filter((c) => c.status !== 'completed' || !['success', 'neutral', 'skipped'].includes(c.conclusion));
    console.log(`ancestor #${a.number} head ${a.headSha.slice(0, 12)}: ${total} checks, ${bad.length} not green`);
    if (total === 0 || bad.length) fail = 1;
  }
  if (fail) { console.error('an ancestor has no green exact-head CI - check/merge the ancestor first'); process.exit(1); }
}

async function mainRegistry() {
  const file = await gh('/contents/pmis/docs/reference/migration-reservations.md?ref=main');
  return parseRegistry(Buffer.from(file.content, 'base64').toString('utf8'));
}

async function collisionsLive(number) {
  const files = [];
  for (let page = 1; ; page++) {
    const rows = await gh(`/pulls/${number}/files?per_page=100&page=${page}`);
    files.push(...rows.map((r) => r.filename));
    if (rows.length < 100) break;
  }
  const claims = migrationClaimsIn(files);
  if (!claims.length) { console.log(`#${number} claims no migration number`); return; }
  const tree = await gh('/git/trees/main?recursive=1');
  const mainClaims = migrationClaimsIn((tree.tree || []).map((e) => e.path));
  const conflicts = claimConflicts(claims, { mainClaims, registry: await mainRegistry() });
  console.log(`#${number} migration claims checked against main + registry: ${claims.map((c) => `${c.number}_${c.name}`).join(', ')}`);
  if (conflicts.length) {
    for (const c of conflicts)
      console.error(`migration collision: ${c.number} claimed here as ${c.claim} but held on ${c.where} by ${c.holder} - renumber with allocate-migration before merging`);
    process.exit(1);
  }
  console.log('no migration-number collision with main or its registry');
}

async function allocateMigration(floor, live) {
  const root = process.cwd();
  const migDir = join(root, 'pmis/apps/api/prisma/migrations');
  const registry = join(root, 'pmis/docs/reference/migration-reservations.md');
  const used = existsSync(migDir)
    ? readdirSync(migDir).map((n) => n.match(/^(\d{4,6})_/)).filter(Boolean).map((m) => Number(m[1]))
    : [];
  const reserved = [];
  const contested = [];
  if (existsSync(registry)) {
    for (const line of readFileSync(registry, 'utf8').split('\n')) {
      const m = line.match(/^\|\s*(\d{4,6})\s*\|/);
      if (m) reserved.push(Number(m[1]));
      const c = line.match(/contested[^0-9]*(\d{4,6})/i);
      if (c) contested.push(Number(c[1]));
    }
  }
  if (live) {
    // A stale carrier tree must not hand out a number main has since taken:
    // main's registry is the claim ledger, so its rows join the taken set.
    for (const n of (await mainRegistry()).keys()) reserved.push(n);
  }
  const next = nextFreeMigration({ used, reserved, contested, floor });
  console.log(next);
  console.error(`reserve it in the same carrier: add a row "| ${next} | <migration_name> | #<carrier> |" to pmis/docs/reference/migration-reservations.md`);
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  const opt = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : d; };
  if (mode === 'waves-live') await wavesLive(Number(opt('--size', '25')));
  else if (mode === 'ancestors-live') await ancestorsLive(Number(opt('--pr', '0')));
  else if (mode === 'allocate-migration')
    await allocateMigration(Number(opt('--floor', rest.includes('--guard') ? String(GUARD_FLOOR) : '9600')), rest.includes('--live'));
  else if (mode === 'collisions-live') await collisionsLive(Number(opt('--pr', '0')));
  else if (mode === 'hot') {
    const files = (opt('--files', '') || '').split(',').filter(Boolean);
    console.log(JSON.stringify(classifyConflict(files), null, 2));
  } else {
    console.error('usage: merge-gates.mjs waves-live|ancestors-live --pr N|collisions-live --pr N|allocate-migration [--guard] [--live]|hot --files a,b');
    process.exit(2);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
