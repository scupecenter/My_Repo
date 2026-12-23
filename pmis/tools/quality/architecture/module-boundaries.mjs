/**
 * Declared module boundaries + engine ownership (architecture audit items
 * 12/13/15/16, 2026-12-21). Quality gate only; never runtime code.
 *
 * 12 Monolith boundaries: every top-level api/src module is declared
 *    exactly once with its layer (platform -> engine -> settings-automation
 *    -> connect -> pmo/project; PMO reads project data, engines never
 *    import PMO). A new module fails CI until it is declared here with its
 *    layer and engine link. Module import cycles are a shrink-only
 *    ratchet: the recorded SCC ceilings in baseline.json may only fall.
 * 13 Engine duplication: ENGINE_OWNERS names exactly one owner module per
 *    concern; a second owner, a missing owner module, or a new *-engine
 *    module that is not a declared owner fails CI. Legacy doors stay
 *    behind their switches in the engines hub (merged), never a parallel
 *    engine.
 * 15 Mirror/contracts (three layers, one source each): the SQL migration
 *    is the source and pmis/db/sql its generated mirror (sync-mirrors.sh
 *    writes missing/differing mirrors and prunes orphans; check-mirrors.sh
 *    fails on missing, differing or orphan mirrors). Prisma is a view of
 *    that SQL: every model has exactly one @@map, no table is mapped
 *    twice, and every mapped table is created by a migration
 *    (prismaSqlDrift). OpenAPI is the contract source and the web
 *    schema.d.ts its generated mirror: paths AND operations must match
 *    exactly (contractOperationDrift), so a method added to the contract
 *    without regenerating the client fails CI.
 * 16 Settings: one registry, one read door, one write door (merged
 *    settings engine). check-architecture fails on any direct write to
 *    the settings table from api/src: consumers read through the resolver
 *    and writers go through admin_save_setting, so no second store or
 *    code-side catalogue can grow back.
 */
export const MODULE_LAYERS = {
  'platform': ['access', 'auth', 'common', 'config', 'db', 'entity-locks', 'file-limits', 'health', 'ops', 'perf', 'permissions', 'platform', 'security'],
  'engine': ['approvals', 'approvals-engine', 'calendar', 'comments', 'data-quality', 'engines', 'engines-hub', 'excel', 'pdf', 'search', 'template-engine', 'workflow'],
  'settings-automation': ['automation-ops', 'jobs', 'settings'],
  'connect': ['connect-advanced', 'connect-ask', 'connect-mobile', 'gis', 'integrations', 'mail', 'maps', 'messages', 'notifications', 'push', 'voice', 'weather'],
  'pmo': ['pmo', 'pmo-allocation', 'pmo-baseline', 'pmo-benefits', 'pmo-demand', 'pmo-exports', 'pmo-features', 'pmo-foundation', 'pmo-governance', 'pmo-integration', 'pmo-path', 'pmo-predictive', 'pmo-reports', 'pmo-risk', 'pmo-wbs', 'pmo-wbs21', 'pmo14', 'portfolio-insight', 'portfolios', 'rollout-plan', 'steering-committee'],
  'project': ['acceptance', 'advanced-ops', 'ai', 'ai-design48', 'ai-governance52', 'ai-qal22', 'announcements', 'ask', 'assignments', 'attendance', 'bi', 'board-pack', 'capacity', 'contract-lifecycle', 'contractors', 'custom-fields', 'custom-registers', 'daily-plan', 'dashboard', 'data-hub', 'delegations', 'departments', 'documents', 'exports', 'field-forms', 'finance-hub', 'follow', 'groups', 'imports', 'insights', 'intake', 'invitations', 'issues', 'kanban', 'knowledge', 'knowledge-base', 'labels', 'library', 'logs', 'mailbox', 'master-import', 'matrix', 'me', 'media', 'meeting-carry', 'meetings', 'presence', 'projects', 'qc', 'reassignment', 'record-templates', 'regions', 'registers', 'relations', 'reports', 'roles', 'sales-readiness', 'scenario', 'schedules', 'site-master', 'sites', 'sla', 'staff-registry', 'status-updates', 'templates', 'time', 'users', 'views', 'warehouse', 'wiki'],
};

/** One owner module per engine concern (item 13). */
export const ENGINE_OWNERS = {
  calendar: 'calendar',
  comments: 'comments',
  data_quality: 'data-quality',
  approvals: 'approvals-engine',
  templates: 'template-engine',
  excel: 'excel',
  pdf: 'pdf',
  search: 'search',
  workflow: 'workflow',
  engines_hub: 'engines-hub',
  graph: 'engines',
};

/** Layers an engine module may import from (never pmo/project/connect). */
const ENGINE_ALLOWED_LAYERS = ['platform', 'engine', 'settings-automation'];

/**
 * Existing engine -> upper-layer imports, recorded 2026-12-21 (item 12).
 * Shrink-only ratchet: a NEW such edge fails CI; removing one warns so the
 * entry is deleted in the same change. Never add a line for new code.
 */
const ENGINE_UPPER_IMPORT_BASELINE = [
  'approvals-engine->ai-design48',
  'calendar->imports',
  'data-quality->documents',
  'engines-hub->ai-design48',
  'excel->documents',
  'excel->imports',
  'template-engine->imports',
  'workflow->documents',
  'workflow->views',
];

function moduleLayerMap() {
  const map = new Map();
  const failures = [];
  for (const [layer, mods] of Object.entries(MODULE_LAYERS)) {
    for (const m of mods) {
      if (map.has(m)) failures.push(`module ${m} declared twice (${map.get(m)} and ${layer})`);
      map.set(m, layer);
    }
  }
  return { map, failures };
}

/** Strongly connected components (Tarjan) over a module -> modules graph. */
export function stronglyConnectedComponents(edges) {
  const index = new Map(); const low = new Map(); const onStack = new Set();
  const stack = []; const sccs = []; let counter = 0;
  const nodes = new Set([...edges.keys(), ...[...edges.values()].flatMap((s) => [...s])]);
  function strong(v) {
    index.set(v, counter); low.set(v, counter); counter += 1;
    stack.push(v); onStack.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!index.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), index.get(w)));
    }
    if (low.get(v) === index.get(v)) {
      const scc = [];
      for (;;) { const w = stack.pop(); onStack.delete(w); scc.push(w); if (w === v) break; }
      if (scc.length > 1) sccs.push(scc.sort());
    }
  }
  for (const v of [...nodes].sort()) if (!index.has(v)) strong(v);
  return sccs.sort((a, b) => b.length - a.length || a.join(',').localeCompare(b.join(',')));
}

/**
 * Validate declared boundaries against the live module list and import
 * graph. `ceilings` is the shrink-only cycle baseline
 * { maxSccCount, maxSccSize } from baseline.json.
 */
export function validateModuleBoundaries(modules, edges, ceilings) {
  const failures = []; const warnings = [];
  const { map, failures: declFailures } = moduleLayerMap();
  failures.push(...declFailures);
  for (const m of modules) {
    if (!map.has(m)) failures.push(`undeclared module: ${m} (declare its layer and engine link in module-boundaries.mjs)`);
  }
  for (const m of map.keys()) {
    if (!modules.includes(m)) warnings.push(`declared module no longer exists; remove it from module-boundaries.mjs: ${m}`);
  }
  // Engine ownership: exactly one existing owner per concern, and every
  // *-engine module is a declared owner (no parallel engine grows back).
  const owners = Object.values(ENGINE_OWNERS);
  for (const [concern, owner] of Object.entries(ENGINE_OWNERS)) {
    if (!modules.includes(owner)) failures.push(`engine concern ${concern} owner module missing: ${owner}`);
    if (map.get(owner) !== 'engine') failures.push(`engine concern ${concern} owner ${owner} is not in the engine layer`);
  }
  if (new Set(owners).size !== owners.length) failures.push('an engine module owns two concerns; one owner per concern');
  for (const m of modules) {
    if (m.endsWith('-engine') && !owners.includes(m)) {
      failures.push(`parallel engine module not a declared owner: ${m} (item 13: one engine per concern)`);
    }
  }
  // Layer direction for engines: no NEW import of pmo/project/connect
  // modules beyond the recorded shrink-only baseline.
  const upperSeen = new Set();
  for (const [from, tos] of edges) {
    if (map.get(from) !== 'engine') continue;
    for (const to of tos) {
      const layer = map.get(to);
      if (layer && !ENGINE_ALLOWED_LAYERS.includes(layer)) {
        const edge = `${from}->${to}`;
        upperSeen.add(edge);
        if (!ENGINE_UPPER_IMPORT_BASELINE.includes(edge)) {
          failures.push(`engine module ${from} imports ${layer} module ${to} (engines sit below PMO/project/connect; new edge beyond baseline)`);
        }
      }
    }
  }
  for (const edge of ENGINE_UPPER_IMPORT_BASELINE) {
    if (!upperSeen.has(edge)) warnings.push(`engine upper-import baseline entry no longer violates; shrink it: ${edge}`);
  }
  // Cycle ratchet (shrink-only): no new SCC, no larger SCC than recorded.
  const sccs = stronglyConnectedComponents(edges);
  const maxSize = sccs.length ? sccs[0].length : 0;
  if (sccs.length > ceilings.maxSccCount) {
    failures.push(`module import cycles grew: ${sccs.length} SCCs > baseline ${ceilings.maxSccCount} (${sccs.map((s) => s.join('+')).join(' | ')})`);
  }
  if (maxSize > ceilings.maxSccSize) {
    failures.push(`largest module import cycle grew: ${maxSize} > baseline ${ceilings.maxSccSize} (${sccs[0].join('+')})`);
  }
  if (sccs.length < ceilings.maxSccCount || maxSize < ceilings.maxSccSize) {
    warnings.push(`module cycles shrank (SCCs ${sccs.length}/${ceilings.maxSccCount}, largest ${maxSize}/${ceilings.maxSccSize}); shrink moduleCycleCeilings in baseline.json`);
  }
  return { failures, warnings, sccs };
}

const CONTRACT_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

/** OpenAPI operations as "METHOD /path" (paths section only). */
function openApiOperations(openapiText) {
  const ops = new Set();
  let inPaths = false;
  let current = null;
  for (const line of openapiText.split('\n')) {
    if (line === 'paths:') { inPaths = true; continue; }
    if (inPaths && /^[a-z]/.test(line)) break;
    if (!inPaths) continue;
    const path = line.match(/^ {2}(\/\S+):/);
    if (path) { current = path[1]; continue; }
    const method = line.match(/^ {4}(get|post|put|patch|delete|head|options):/);
    if (method && current) ops.add(`${method[1].toUpperCase()} ${current}`);
  }
  return ops;
}

/** Generated schema.d.ts operations as "METHOD /path" (`x?: never` is absent). */
function schemaDtsOperations(schemaDtsText) {
  const ops = new Set();
  let current = null;
  for (const line of schemaDtsText.split('\n')) {
    const path = line.match(/^ {4}"(\/[^"]+)": \{/);
    if (path) { current = path[1]; continue; }
    const method = line.match(/^ {8}(get|post|put|patch|delete|head|options): operations\[/);
    if (method && current) ops.add(`${method[1].toUpperCase()} ${current}`);
  }
  return ops;
}

/**
 * Item 15 contract drift: the generated web client must carry exactly the
 * operations of the OpenAPI source — a path present in both with a method
 * missing on one side is drift, not parity.
 */
export function contractOperationDrift(openapiText, schemaDtsText) {
  const contract = openApiOperations(openapiText);
  const generated = schemaDtsOperations(schemaDtsText);
  const failures = [];
  for (const op of [...contract].sort()) {
    if (!generated.has(op)) failures.push(`schema.d.ts missing OpenAPI operation ${op}; run gen:api`);
  }
  for (const op of [...generated].sort()) {
    if (!contract.has(op)) failures.push(`schema.d.ts has operation not in OpenAPI ${op}; run gen:api`);
  }
  return failures;
}

/** Tables a migration creates (comments never create anything). */
function sqlCreatedTables(sqlTexts) {
  const created = new Set();
  for (const text of sqlTexts) {
    const live = text.replace(/--.*$/gm, '');
    for (const m of live.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      created.add(m[1].toLowerCase());
    }
  }
  return created;
}

/**
 * Item 15 Prisma/SQL drift: Prisma models are a view of the SQL source, so
 * every @@map table must be created by a migration. SQL-only tables (the
 * database doors) are the third layer by design and are not drift.
 */
export function prismaSqlDrift(schemaPrismaText, sqlTexts) {
  const created = sqlCreatedTables(sqlTexts);
  const failures = [];
  for (const [, name, body] of schemaPrismaText.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)) {
    for (const [, table] of body.matchAll(/@@map\("([^"]+)"\)/g)) {
      if (!created.has(table.toLowerCase())) {
        failures.push(`prisma model ${name} maps to ${table}, which no migration creates (item 15)`);
      }
    }
  }
  return failures;
}

const LAYERS = ['entry', 'platform', 'engine', 'pmo', 'steering', 'feature'];

/** Forbidden dependency directions, by layer of the importing unit. */
const FORBIDDEN_DIRECTIONS = {
  entry: [],
  platform: ['pmo', 'steering', 'feature', 'engine', 'entry'],
  engine: ['pmo', 'steering', 'entry'],
  pmo: ['steering', 'entry'],
  steering: ['entry'],
  feature: ['steering', 'entry'],
};

/** Strongly connected components of size > 1 over unit->unit edges (Tarjan). */
export function findCycles(edges) {
  const graph = new Map();
  const nodes = new Set();
  for (const [from, to] of edges) {
    nodes.add(from);
    nodes.add(to);
    if (!graph.has(from)) graph.set(from, new Set());
    graph.get(from).add(to);
  }
  let next = 0;
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const cycles = [];
  function strong(v) {
    index.set(v, next);
    low.set(v, next);
    next += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.get(v) || []) {
      if (!index.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v), index.get(w)));
      }
    }
    if (low.get(v) === index.get(v)) {
      const component = [];
      let w;
      do {
        w = stack.pop();
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      if (component.length > 1) cycles.push(component.sort());
    }
  }
  for (const v of [...nodes].sort()) if (!index.has(v)) strong(v);
  return cycles.sort((a, b) => a.join(',').localeCompare(b.join(',')));
}

/**
 * Validate declared boundaries against the observed unit graph.
 * registry: { units: [{unit, layer, engine}], engineOwners: {key: unit},
 *             layerViolationBaseline: ['from->to'], cycleBaseline: [[unit]] }
 * edges: [[fromUnit, toUnit]] observed cross-unit imports.
 */
export function validateBoundaries(registry, edges) {
  const failures = [];
  const declared = new Map();
  for (const row of registry.units || []) {
    if (declared.has(row.unit)) failures.push(`duplicate unit ${row.unit} in module-boundaries.json`);
    declared.set(row.unit, row);
    if (!LAYERS.includes(row.layer)) failures.push(`unit ${row.unit} has unknown layer ${row.layer}`);
    if (row.engine && !(row.engine in (registry.engineOwners || {}))) {
      failures.push(`unit ${row.unit} has unresolved engine link ${row.engine}`);
    }
    if (row.layer === 'engine' && !row.engine) {
      failures.push(`engine unit ${row.unit} declares no engine concern`);
    }
  }
  for (const [key, owner] of Object.entries(registry.engineOwners || {})) {
    if (!declared.has(owner)) failures.push(`engine ${key} owner unit ${owner} is not declared`);
  }
  const baseline = new Set(registry.layerViolationBaseline || []);
  const seenEdges = new Set();
  for (const [from, to] of edges) {
    if (!declared.has(from)) failures.push(`undeclared unit ${from} imports ${to}; declare it in module-boundaries.json`);
    if (!declared.has(to)) failures.push(`undeclared unit ${to} imported by ${from}; declare it in module-boundaries.json`);
    const edge = `${from}->${to}`;
    if (seenEdges.has(edge) || !declared.has(from) || !declared.has(to)) continue;
    seenEdges.add(edge);
    const fromLayer = declared.get(from).layer;
    const toLayer = declared.get(to).layer;
    if ((FORBIDDEN_DIRECTIONS[fromLayer] || []).includes(toLayer) && !baseline.has(edge)) {
      failures.push(
        `forbidden layer direction ${edge} (${fromLayer} -> ${toLayer}); route through the owning engine/platform door instead`,
      );
    }
  }
  const cycleBaseline = new Set((registry.cycleBaseline || []).map((c) => [...c].sort().join(',')));
  for (const cycle of findCycles(edges)) {
    if (!cycleBaseline.has(cycle.join(','))) {
      failures.push(
        `new import cycle across ${cycle.length} units: ${cycle.join(', ')}; break it through the owning engine instead of adding a back-import`,
      );
    }
  }
  return failures;
}

/**
 * Validate one-engine-per-concern ownership.
 * files: [{path, concern}] every engine file found in the tree (concern null
 * when unmapped). registryKeys: keys parsed from engines/orchestration.ts.
 */
export function validateEngineOwnership(registry, files, registryKeys) {
  const failures = [];
  const seen = new Set();
  for (const key of registryKeys) {
    if (seen.has(key)) failures.push(`duplicate engine key ${key} in the orchestration registry`);
    seen.add(key);
    if (!(key in (registry.engineOwners || {}))) {
      failures.push(`engine ${key} has no owner unit in module-boundaries.json`);
    }
  }
  for (const key of Object.keys(registry.engineOwners || {})) {
    if (!seen.has(key)) failures.push(`engine owner declared for ${key} but the orchestration registry has no such engine`);
  }
  const parallelBaseline = new Set(registry.parallelEngineBaseline || []);
  for (const file of files) {
    if (!file.concern) {
      failures.push(`unmapped engine file ${file.path}; map it to its one engine concern in module-boundaries.json`);
      continue;
    }
    if (!seen.has(file.concern)) {
      failures.push(`engine file ${file.path} maps to unknown concern ${file.concern}`);
      continue;
    }
    const unit = file.path.split('/')[4] || '';
    const owner = registry.engineOwners[file.concern];
    if (unit !== owner && !parallelBaseline.has(`${file.concern}:${unit}`)) {
      failures.push(
        `parallel engine path: ${file.path} implements concern ${file.concern} in unit ${unit}, whose owner is ${owner}; remove the parallel path or move it into the owner`,
      );
    }
  }
  return failures;
}

/** Parse the orchestration registry rows: keys plus link resolution. */
export function parseEngineRegistry(text) {
  const rows = [...text.matchAll(/^\s*\['([a-z0-9_]+)',\s*'(?:pmis|pmo|both)',\s*\[[^\]]*\],\s*\[([^\]]*)\]/gm)];
  const keys = rows.map((m) => m[1]);
  const failures = [];
  const keySet = new Set(keys);
  for (const [, key, links] of rows) {
    for (const link of links.matchAll(/'([a-z0-9_]+)'/g)) {
      if (!keySet.has(link[1])) failures.push(`engine ${key} links to unknown engine ${link[1]}`);
    }
  }
  if (keys.length === 0) failures.push('orchestration registry parsed to zero engines; the registry format changed');
  return { keys, failures };
}
