import { describe, expect, it } from 'vitest';
import { REPORTS, reportByKey, sourceKindOf } from '../src/reports/report-catalogue';
import { REPO_LINK_COLUMNS, repoLinkReportRow } from '../src/reports/repo-links-report.rules';

/** Packages 11/32/52 point 9: Report Center surface (unit, mock rows only). */
describe('repo links report surface', () => {
  it('is a ready report on its own source, grouped by state', () => {
    const def = reportByKey('repo_links');
    expect(def).toBeDefined();
    expect(def?.source).toBe('repo_links');
    expect(sourceKindOf(def!)).toBe('repo_links');
    expect(def?.group_by).toBe('state');
    expect(REPORTS.filter((r) => r.key === 'repo_links')).toHaveLength(1);
  });

  it('maps a link row without any secret material', () => {
    const row = repoLinkReportRow({
      provider: 'gitlab', repo_full_name: 'g/p', external_kind: 'issue',
      pr_number: 3, pr_title: 'Bug', pr_url: 'https://gitlab.com/g/p/-/issues/3',
      state: 'open', ci_status: 'failure', sync_status: 'conflict',
      region_id: 2, last_seen_at: '2026-12-27T09:00:00.000Z',
      webhook_secret_enc: 'sealed', api_token_enc: 'sealed',
    } as never);
    expect(row).toMatchObject({
      provider: 'gitlab', repo: 'g/p', kind: 'issue', number: 3,
      state: 'open', ci_status: 'failure', sync_status: 'conflict', region: '2',
    });
    expect(JSON.stringify(row)).not.toContain('sealed');
    expect(Object.keys(row).sort()).toEqual(REPO_LINK_COLUMNS.map((c) => c.code).sort());
  });

  it('keeps every provider on the one report (11 GitHub, 32 release, 52 GitLab/Bitbucket)', () => {
    for (const provider of ['github', 'gitlab', 'bitbucket']) {
      const row = repoLinkReportRow({
        provider, repo_full_name: 'o/r', external_kind: 'pull_request', pr_number: 1,
        pr_title: '', pr_url: '', state: 'merged', ci_status: 'success',
        sync_status: 'applied', region_id: null, last_seen_at: '2026-12-27T09:00:00.000Z',
      } as never);
      expect(row.provider).toBe(provider);
      expect(row.region).toBe('');
    }
  });
});
