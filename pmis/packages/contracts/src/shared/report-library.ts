/**
 * Report library organisation (C1-1, migration 10260): pure helpers shared by the API service and the
 * web library. No database access here, so this module is unit-tested without a database.
 * One owner (jscpd wave 2): the web module re-exports this file, so the
 * validation/helpers exist once for API and web.
 */

/** The canonical slug of a folder or tag name: lower case, runs of other characters become one dash. */
export const normalizeTagSlug = (name: string): string =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-').split('-').filter(Boolean).join('-');

export const isValidFolderName = (name: string): boolean => {
  const t = name.trim();
  return t.length >= 1 && t.length <= 80;
};

export interface LibraryFolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  slug: string;
  owner_id: string | null;
  report_count: number;
  row_version: number;
}

export interface LibraryFolderNode extends LibraryFolderRow {
  children: LibraryFolderNode[];
}

/**
 * Nests flat folder rows into a tree and rolls each folder's report_count up from its subtree, so a
 * folder shows the reports in it and below it. A row whose parent is missing (or a cycle, which the
 * database trigger forbids) is kept at the root instead of dropped, so no folder ever disappears.
 */
export const buildFolderTree = (rows: LibraryFolderRow[]): LibraryFolderNode[] => {
  const byId = new Map<string, LibraryFolderNode>();
  for (const r of rows) byId.set(r.id, { ...r, children: [] });
  const roots: LibraryFolderNode[] = [];
  for (const r of rows) {
    const node = byId.get(r.id) as LibraryFolderNode;
    const parent = r.parent_id ? byId.get(r.parent_id) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  const rollUp = (n: LibraryFolderNode, seen: Set<string>): number => {
    if (seen.has(n.id)) return 0;
    seen.add(n.id);
    let total = n.report_count;
    for (const c of n.children) total += rollUp(c, seen);
    n.report_count = total;
    return total;
  };
  for (const r of roots) rollUp(r, new Set());
  const sort = (ns: LibraryFolderNode[]): void => {
    ns.sort((a, b) => a.name.localeCompare(b.name));
    for (const n of ns) sort(n.children);
  };
  sort(roots);
  return roots;
};

export interface LibraryReport {
  id: string;
  name: string;
  screen_key: string;
  folder: { id: string; name: string; slug: string } | null;
  tags: { id: string; slug: string; name: string }[];
  favourite: boolean;
  updated_at: string;
}

/** Client-side text filter over library rows: report name, folder name, tag name or slug. */
export const filterLibraryReports = (items: LibraryReport[], q: string): LibraryReport[] => {
  const needle = q.trim().toLowerCase();
  if (!needle) return items;
  return items.filter(
    (r) =>
      r.name.toLowerCase().includes(needle) ||
      (r.folder?.name.toLowerCase().includes(needle) ?? false) ||
      r.tags.some((t) => t.name.toLowerCase().includes(needle) || t.slug.includes(needle)),
  );
};
