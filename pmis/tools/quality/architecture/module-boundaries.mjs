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
 * 39 Axes + offline (item 39, inside #4414): the four product axes PMO,
 *    O&M, AI and Reporting are named explicitly in MODULE_AXES with
 *    direction rules (AI and Reporting are read-side: they never import
 *    the PMO/O&M core; O&M never imports Reporting; recorded legacy
 *    cross-axis edges are a shrink-only baseline, a new one fails).
 *    validateOfflineOnPremGuard fails when a shipped default outside an
 *    activation template points at an external provider, when boot/config
 *    code throws for a missing external-provider environment variable, or
 *    when the OTel defaults stop shipping OFF with an empty endpoint:
 *    no external provider may become a condition for operating on-prem.
 * 16 Settings: one registry, one read door, one write door (merged
 *    settings engine). check-architecture fails on any direct write to
 *    the settings table from api/src: consumers read through the resolver
 *    and writers go through admin_save_setting, so no second store or
 *    code-side catalogue can grow back.
 */
export const MODULE_LAYERS = {
  'platform': ['access', 'auth', 'common', 'config', 'db', 'entity-locks', 'file-limits', 'health', 'ops', 'perf', 'permissions', 'platform', 'security', 'security-completion', 'sso', 'trust'],  'engine': ['approvals', 'approvals-engine', 'calendar', 'comments', 'data-quality', 'engines', 'engines-hub', 'excel', 'pdf', 'search', 'template-engine', 'workflow'],
  'settings-automation': ['automation-ops', 'automation-suite', 'automation-tower', 'jobs', 'settings'],
  'platform': ['access', 'auth', 'common', 'config', 'db', 'entity-locks', 'file-limits', 'health', 'ops', 'perf', 'permissions', 'platform', 'security', 'security-completion', 'sso'],  'engine': ['approvals', 'approvals-engine', 'calendar', 'comments', 'data-quality', 'engines', 'engines-hub', 'excel', 'pdf', 'search', 'template-engine', 'workflow'],
  'settings-automation': ['automation-ops', 'automation-suite', 'automation-tower', 'jobs', 'observability', 'settings'],
  'connect': ['connect-advanced', 'connect-ask', 'connect-mobile', 'erp-sync', 'gis', 'integrations', 'jira-sync', 'mail', 'maps', 'messages', 'notifications', 'push', 'voice', 'weather'],
  'pmo': ['governance', 'methodology', 'methodology-linkage', 'pmo', 'pmo-allocation', 'pmo-baseline', 'pmo-benefits', 'pmo-demand', 'pmo-exports', 'pmo-features', 'pmo-foundation', 'pmo-governance', 'pmo-integration', 'pmo-path', 'pmo-predictive', 'pmo-reports', 'pmo-risk', 'pmo-tail', 'pmo-wbs', 'pmo-wbs21', 'pmo14', 'portfolio-insight', 'portfolios', 'rollout-plan', 'steering-committee'],
  'project': ['acceptance', 'advanced-ops', 'assets', 'ai', 'ai-design48', 'ai-governance52', 'ai-qal22', 'announcements', 'ask', 'assignments', 'attendance', 'bi', 'board-pack', 'capacity', 'contract-lifecycle', 'contractors', 'custom-fields', 'custom-registers', 'daily-plan', 'dashboard', 'data-hub', 'delegations', 'departments', 'document-lifecycle', 'documents', 'exports', 'field-forms', 'finance-hub', 'follow', 'groups', 'imports', 'insights', 'intake', 'invitations', 'issues', 'kanban', 'knowledge', 'knowledge-base', 'labels', 'library', 'logs', 'mailbox', 'master-import', 'matrix', 'me', 'media', 'meeting-carry', 'meetings', 'presence', 'projects', 'qc', 'qr', 'reassignment', 'record-templates', 'regions', 'registers', 'relations', 'reports', 'roles', 'sales-readiness', 'scenario', 'schedules', 'site-master', 'sites', 'sla', 'staff-registry', 'status-updates', 'templates', 'time', 'users', 'views', 'warehouse', 'wiki'],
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
  // Item 39: named PMO/O&M/AI/Reporting axes and their direction rules.
  const axes = validateModuleAxes(modules, edges);
  failures.push(...axes.failures);
  warnings.push(...axes.warnings);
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


/**
 * Item 39: the four product axes, named explicitly. PMO is the pmo layer;
 * O&M is the operational core (acceptance/custody surface, SLA, sites,
 * spares warehouse, field forms); AI and Reporting are read-side axes.
 * Reporting may overlap PMO (pmo-reports, portfolio-insight are PMO-owned
 * reporting); PMO, O&M and AI are disjoint.
 */
export const MODULE_AXES = {
  pmo: [...MODULE_LAYERS.pmo],
  om: ['acceptance', 'advanced-ops', 'field-forms', 'site-master', 'sites', 'sla', 'status-updates', 'warehouse'],
  ai: ['ai', 'ai-design48', 'ai-governance52', 'ai-qal22', 'ask', 'connect-ask'],
  reporting: ['bi', 'board-pack', 'dashboard', 'pmo-reports', 'portfolio-insight', 'reports'],
};

/**
 * Cross-axis edges that already exist, recorded 2026-12-26 (item 39).
 * Shrink-only ratchet: a NEW cross-axis edge in a guarded direction
 * fails CI; removing one warns so the entry is deleted in the same
 * change. Never add a line for new code. Guarded directions:
 * ai -> pmo/om and reporting -> pmo/om (read-side axes read through
 * governed doors, never core internals), om -> reporting (the
 * operational core never depends on reporting), and any new
 * pmo/om -> ai or pmo -> reporting/om edge beyond this list.
 */
const AXIS_EDGE_BASELINE = [
  'om->ai:sites->ai',
  'om->pmo:sites->pmo-allocation',
  'om->pmo:sites->pmo-baseline',
  'om->pmo:sites->pmo-predictive',
  'pmo->ai:pmo->ai-design48',
  'pmo->ai:pmo-features->ai-design48',
  'pmo->ai:pmo-path->ai-design48',
  'pmo->ai:pmo-wbs21->ai-design48',
  'pmo->ai:pmo-wbs21->ask',
  'pmo->ai:pmo14->ai-design48',
  'pmo->om:pmo-exports->sites',
  'pmo->reporting:pmo-foundation->dashboard',
  'pmo->reporting:pmo-reports->bi',
  'pmo->reporting:pmo-reports->dashboard',
  'pmo->reporting:portfolios->dashboard',
  'reporting->ai:reports->ai-design48',
  'reporting->ai:reports->ask',
  'reporting->om:dashboard->sites',
];
const GUARDED_AXIS_DIRECTIONS = new Set([
  'ai->pmo', 'ai->om', 'reporting->pmo', 'reporting->om', 'om->reporting',
  'om->ai', 'om->pmo', 'pmo->ai', 'pmo->om', 'pmo->reporting', 'reporting->ai',
]);

function axisOf(module) {
  return Object.entries(MODULE_AXES)
    .filter(([, mods]) => mods.includes(module))
    .map(([axis]) => axis);
}

/** Item 39 axis validation, called from validateModuleBoundaries. */
export function validateModuleAxes(modules, edges) {
  const failures = []; const warnings = [];
  for (const [axis, mods] of Object.entries(MODULE_AXES)) {
    for (const m of mods) {
      if (!modules.includes(m)) failures.push(`axis ${axis} names missing module: ${m} (item 39)`);
    }
  }
  for (const m of modules) {
    const axes = axisOf(m).filter((a) => a !== 'reporting');
    if (axes.length > 1) failures.push(`module ${m} sits in two core axes (${axes.join(', ')}); PMO, O&M and AI are disjoint (item 39)`);
  }
  const seen = new Set();
  for (const [from, tos] of edges) {
    for (const to of tos) {
      for (const a of axisOf(from)) {
        for (const b of axisOf(to)) {
          if (a === b || MODULE_AXES[a].includes(to)) continue;
          const direction = `${a}->${b}`;
          if (!GUARDED_AXIS_DIRECTIONS.has(direction)) continue;
          const edge = `${direction}:${from}->${to}`;
          seen.add(edge);
          if (!AXIS_EDGE_BASELINE.includes(edge)) {
            failures.push(`cross-axis import ${from} (${a}) -> ${to} (${b}) beyond the item 39 baseline; read-side axes use governed doors, the operational core never depends on reporting/AI`);
          }
        }
      }
    }
  }
  for (const edge of AXIS_EDGE_BASELINE) {
    if (!seen.has(edge)) warnings.push(`axis baseline entry no longer violates; shrink it: ${edge}`);
  }
  return { failures, warnings };
}

/**
 * Item 39 Offline/On-Prem guard. `sources` is [{ path, text }] over
 * api/src. No external provider may become a condition for operating:
 *  - a shipped default outside an activation template (integrations/)
 *    must not point at an external provider endpoint;
 *  - boot/config code must not throw for a missing external-provider
 *    environment variable (activation is from Settings, OFF by default);
 *  - the OTel surface itself ships OFF with an empty exporter endpoint
 *    (database store only) until an admin activates it.
 */
export function validateOfflineOnPremGuard(sources) {
  const failures = [];
  const externalDefault = /(endpoint|endpointUrl|base_url|baseUrl|api_url|apiUrl|provider_url|providerUrl)\s*[:=]\s*['"`]https?:\/\//i;
  const bootThrow = /throw new Error\([^)]*(process\.env|environment variable)[^)]*(required|must|missing)/i;
  for (const { path, text } of sources) {
    const inActivationTemplate = path.includes('/integrations/') || path.startsWith('integrations/');
    if (!inActivationTemplate) {
      for (const line of text.split('\n')) {
        if (externalDefault.test(line)) {
          failures.push(`offline/on-prem: shipped external-provider default outside an activation template: ${path}: ${line.trim().slice(0, 140)}`);
        }
      }
    }
    if (bootThrow.test(text)) {
      failures.push(`offline/on-prem: boot/config throws for a missing external-provider environment variable: ${path}; activation belongs in Settings, OFF by default`);
    }
    if (path.endsWith('observability/otel.ts')) {
      if (!/enabled:\s*false/.test(text) || !/endpoint:\s*''/.test(text)) {
        failures.push('offline/on-prem: OTel defaults must ship OFF with an empty exporter endpoint (database store only) until activated from Settings');
      }
    }
  }
  return failures;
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
