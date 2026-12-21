/**
 * Declared module boundaries + one-engine-per-concern ownership
 * (architecture audit items 12 and 13).
 *
 * Check/documentation only; never part of system operation. No dependencies.
 *
 * Item 12 (monolith without module boundaries): every top-level unit under
 * pmis/apps/api/src is declared in module-boundaries.json with its layer
 * (entry / platform / engine / pmo / steering / feature) and the engine
 * concern it belongs to, when it has one. The gate fails on an undeclared
 * or duplicate unit, an unresolved engine link, a forbidden layer
 * direction (engines never import PMO, PMO never imports the steering
 * layer above it, platform never imports feature/engine/PMO code, nothing
 * imports the entry files), and any import cycle that is not exactly a
 * recorded shrink-only baseline cycle. A baselined cycle that grows by one
 * unit is a new cycle and fails: baselines only shrink.
 *
 * Item 13 (engine duplication): the orchestration registry
 * (engines/orchestration.ts) is the one list of engine concerns. Every key
 * has exactly one owner unit in module-boundaries.json, every engine file
 * in the tree is mapped to exactly one concern, and an engine file for a
 * concern living in a unit other than its owner is a parallel engine path
 * and fails unless it is a recorded shrink-only baseline entry. Removing
 * a parallel path means deleting its baseline entry in the same change.
 */

export const LAYERS = ['entry', 'platform', 'engine', 'pmo', 'steering', 'feature'];

/** Forbidden dependency directions, by layer of the importing unit. */
export const FORBIDDEN_DIRECTIONS = {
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
