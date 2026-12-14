/**
 * C1-14 (migration 10321): the pure lineage builder. A report definition
 * names its columns; each column names its register (source), its column in
 * that register, and any computed-field transform in between. The builder
 * turns that into a graph (source -> column -> report) and prunes every
 * branch whose source the caller may not see — a pruned branch never reaches
 * the stored snapshot.
 */

export interface LineageColumn {
  /** The column name as shown in the report. */
  name: string;
  /** The register the column came from (source key src_<register_key>). */
  source_key: string;
  /** The column in the source register. */
  source_column: string;
  /** A computed field / transform applied between source and report, if any. */
  transform?: string;
}

export interface LineageDefinition {
  report_key: string;
  columns: LineageColumn[];
}

export interface LineageNode {
  id: string;
  kind: 'source' | 'column' | 'transform' | 'report';
  label: string;
  source_key?: string;
  register_key?: string;
  column?: string;
  transform?: string;
}

export interface LineageSnapshot {
  nodes: LineageNode[];
  edges: { from: string; to: string }[];
}

/** Build the lineage graph of a report definition, pruned to `visibleSources` (null = no pruning). */
export function buildLineage(def: LineageDefinition, visibleSources: string[] | null): LineageSnapshot {
  const nodes: LineageNode[] = [];
  const edges: { from: string; to: string }[] = [];
  const seen = new Set<string>();
  const add = (n: LineageNode) => { if (!seen.has(n.id)) { seen.add(n.id); nodes.push(n); } };
  const reportId = `report:${def.report_key}`;
  const visibleColumns = def.columns.filter((c) => visibleSources === null || visibleSources.includes(c.source_key));
  if (visibleColumns.length === 0) return { nodes: [], edges: [] };
  add({ id: reportId, kind: 'report', label: def.report_key });
  for (const col of visibleColumns) {
    const registerKey = col.source_key.replace(/^src_/, '');
    const sourceId = `source:${col.source_key}`;
    const columnId = `column:${col.source_key}:${col.source_column}`;
    add({ id: sourceId, kind: 'source', label: registerKey, source_key: col.source_key, register_key: registerKey });
    add({ id: columnId, kind: 'column', label: col.source_column, source_key: col.source_key, register_key: registerKey, column: col.source_column });
    edges.push({ from: sourceId, to: columnId });
    if (col.transform) {
      const transformId = `transform:${col.source_key}:${col.name}`;
      add({ id: transformId, kind: 'transform', label: col.transform, source_key: col.source_key, transform: col.transform });
      edges.push({ from: columnId, to: transformId });
      edges.push({ from: transformId, to: reportId });
    } else {
      edges.push({ from: columnId, to: reportId });
    }
  }
  return { nodes, edges };
}

/** The source keys a definition uses, in first-use order. */
export function lineageSources(def: LineageDefinition): string[] {
  const out: string[] = [];
  for (const c of def.columns) if (!out.includes(c.source_key)) out.push(c.source_key);
  return out;
}

/** Validate a lineage definition the way the snapshot door does. */
export function lineageProblem(def: unknown): string | null {
  if (typeof def !== 'object' || def === null) return 'The report definition must be an object.';
  const d = def as { report_key?: unknown; columns?: unknown };
  if (typeof d.report_key !== 'string' || d.report_key.trim().length < 1 || d.report_key.length > 120) return 'A report key of 1 to 120 characters.';
  if (!Array.isArray(d.columns) || d.columns.length < 1) return 'A report needs at least one column.';
  for (const c of d.columns as { name?: unknown; source_key?: unknown; source_column?: unknown }[]) {
    if (typeof c.name !== 'string' || c.name.length < 1) return 'Every column needs a name.';
    if (typeof c.source_key !== 'string' || !/^src_[a-z][a-z0-9_]{1,60}$/.test(c.source_key)) return 'Every column needs a source key (src_<register>).';
    if (typeof c.source_column !== 'string' || c.source_column.length < 1) return 'Every column needs a source column.';
  }
  return null;
}
