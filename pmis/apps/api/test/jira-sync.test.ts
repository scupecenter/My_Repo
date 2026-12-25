import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { jiraAuthHeader, jiraSearchUrl, parseJiraSearch } from '../src/jira-sync/jira-sync.providers';
import { jiraRunSchema } from '../src/jira-sync/jira-sync.schema';

/** FT-42 (migration 7230): the Jira sync, off by default. Pure checks, no database, no network. */
const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '7230_jira_sync', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '7230_jira_sync.sql'), 'utf8');
const catalogue = JSON.parse(/SELECT '(\[[\s\S]*?\])'::jsonb/.exec(mig)![1]!) as { group: string; key: string; kind: string; min?: number; max?: number; default: unknown }[];

describe('jira sync', () => {
  it('the migration and its mirror are identical', () => {
    expect(mig).toBe(mirror);
  });

  it('the jira catalogue group has the three keys, off by default', () => {
    const by = Object.fromEntries(catalogue.filter((c) => c.group === 'jira').map((c) => [c.key, c]));
    expect(Object.keys(by).sort()).toEqual(['jira.enabled', 'jira.max_items_per_run', 'jira.sync_interval_minutes']);
    expect(by['jira.enabled']).toMatchObject({ kind: 'bool', default: false });
    expect([by['jira.sync_interval_minutes']!.min, by['jira.sync_interval_minutes']!.max, by['jira.sync_interval_minutes']!.default]).toEqual([5, 1440, 60]);
    expect([by['jira.max_items_per_run']!.min, by['jira.max_items_per_run']!.max, by['jira.max_items_per_run']!.default]).toEqual([1, 200, 50]);
    expect(catalogue.filter((c) => c.group === 'timing')).toHaveLength(4);
  });

  it('adds no trigger, no role and no permission key; the doors are definer-owned and closed to PUBLIC', () => {
    expect(mig).not.toMatch(/CREATE TRIGGER/i);
    expect(mig).not.toMatch(/CREATE ROLE/i);
    expect(mig).toMatch(/OWNER TO pmis_definer/);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION %s FROM PUBLIC/);
    expect(mig).toMatch(/GRANT EXECUTE ON FUNCTION %s TO pmis_app/);
    expect(mig).toContain("calc_require_admin('admin.settings', false)");
  });

  it('registers the mirror with the data reset, the site_weather decision of 5067', () => {
    expect(mig).toContain("(''jira_issues'', ''delete'', ''sites''");
    expect(mig).toContain('GRANT SELECT, DELETE ON public.jira_issues TO pmis_reset_owner');
  });

  it('the search URL is https only and carries the project and the limit', () => {
    const u = jiraSearchUrl('https://acme.atlassian.net/', 'PMIS', 50);
    expect(u).toContain('https://acme.atlassian.net/rest/api/3/search?jql=');
    expect(u).toContain('maxResults=50');
    expect(jiraSearchUrl('http://acme.atlassian.net/', 'PMIS', 50)).toBeNull();
    expect(jiraSearchUrl('not a url', 'PMIS', 50)).toBeNull();
  });

  it('the auth header is Basic of email:token', () => {
    expect(jiraAuthHeader('a@b.c', 'tok')).toBe(`Basic ${Buffer.from('a@b.c:tok').toString('base64')}`);
  });

  it('parses a search page and skips non-issues', () => {
    const page = {
      issues: [
        { key: 'PMIS-1', fields: { summary: 'Pump room leak', status: { name: 'In Progress' }, assignee: { displayName: 'Sara' }, updated: '2026-12-05T10:00:00.000+0000' } },
        { key: 'PMIS-2', fields: { summary: 'No status', assignee: null, updated: '2026-12-05T11:00:00.000+0000' } },
        { key: '', fields: { summary: 'no key', updated: 'x' } },
        { fields: { summary: 'no key at all', updated: 'x' } },
      ],
    };
    const rows = parseJiraSearch(page, 'PMIS');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ issue_key: 'PMIS-1', project_key: 'PMIS', summary: 'Pump room leak', status: 'In Progress', assignee: 'Sara' });
    expect(rows[1]).toMatchObject({ issue_key: 'PMIS-2', status: 'unknown', assignee: null });
    expect(parseJiraSearch(null, 'PMIS')).toEqual([]);
    expect(parseJiraSearch({}, 'PMIS')).toEqual([]);
  });

  it('a manual run needs a reason', () => {
    expect(jiraRunSchema.safeParse({ reason: 'Sync now' }).success).toBe(true);
    expect(jiraRunSchema.safeParse({}).success).toBe(false);
    expect(jiraRunSchema.safeParse({ reason: 'x', extra: 1 }).success).toBe(false);
  });
});
