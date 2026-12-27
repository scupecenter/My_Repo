/**
 * Packages 11/32/52 Report Center surface: the repository-links ready
 * report reads the one link register (github_links joined to its repository)
 * for GitHub (incl. Release publishing), GitLab and Bitbucket. Pure mapping
 * only — the service owns the admin gate and the query; no secret material
 * (webhook secret, API token) ever reaches a report row.
 */

export interface RepoLinkReportColumn {
  code: string;
  label_en: string;
  label_ar: string;
  kind: 'text' | 'number' | 'date';
}

export const REPO_LINK_COLUMNS: RepoLinkReportColumn[] = [
  { code: 'provider', label_en: 'Provider', label_ar: 'المزود', kind: 'text' },
  { code: 'repo', label_en: 'Repository', label_ar: 'المستودع', kind: 'text' },
  { code: 'kind', label_en: 'Kind', label_ar: 'النوع', kind: 'text' },
  { code: 'number', label_en: 'Number', label_ar: 'الرقم', kind: 'number' },
  { code: 'title', label_en: 'Title', label_ar: 'العنوان', kind: 'text' },
  { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
  { code: 'ci_status', label_en: 'CI status', label_ar: 'حالة CI', kind: 'text' },
  { code: 'sync_status', label_en: 'Sync status', label_ar: 'حالة المزامنة', kind: 'text' },
  { code: 'region', label_en: 'Region', label_ar: 'المنطقة', kind: 'text' },
  { code: 'url', label_en: 'Link', label_ar: 'الرابط', kind: 'text' },
  { code: 'created_at', label_en: 'Last seen', label_ar: 'آخر ظهور', kind: 'date' },
];

export interface RepoLinkDbRow {
  provider: string;
  repo_full_name: string;
  external_kind: string;
  pr_number: number;
  pr_title: string;
  pr_url: string;
  state: string;
  ci_status: string;
  sync_status: string;
  region_id: number | null;
  last_seen_at: string;
}

/** One report row: exactly the declared columns, nothing else from the DB row. */
export function repoLinkReportRow(r: RepoLinkDbRow): Record<string, unknown> {
  return {
    provider: r.provider,
    repo: r.repo_full_name,
    kind: r.external_kind,
    number: r.pr_number,
    title: r.pr_title,
    state: r.state,
    ci_status: r.ci_status,
    sync_status: r.sync_status,
    region: r.region_id === null ? '' : String(r.region_id),
    url: r.pr_url,
    created_at: r.last_seen_at,
  };
}
