import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { jiraPagedList } from '../src/integrations/jira-rest';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('Jira pagination + DLQ (18)', () => {
  it('comments/worklogs pagination follows total beyond 100, no cap', async () => {
    const pages: Record<number, unknown> = {
      0: { comments: Array.from({ length: 100 }, (_, i) => ({ id: String(i) })), total: 250 },
      100: { comments: Array.from({ length: 100 }, (_, i) => ({ id: String(100 + i) })), total: 250 },
      200: { comments: Array.from({ length: 50 }, (_, i) => ({ id: String(200 + i) })), total: 250 },
    };
    const call = async (_m: string, path: string) => {
      const startAt = Number(new URLSearchParams(path.split('?')[1]).get('startAt') ?? 0);
      return { status: 200, json: pages[startAt] as Record<string, unknown> };
    };
    const r = await jiraPagedList(call as never, '/rest/api/3/issue/X/comment', 'comments');
    expect(r.ok).toBe(true);
    expect(r.items.length).toBe(250);
  });
  it('static: DLQ on by default, FORCE RLS all jira tables, outbox sole, no fetch/env', () => {
    const sql = read('../../../db/sql/12762_jira_dlq_rls.sql');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('sync_links');
    expect(sql).toContain('sync_events');
    expect(sql).toContain('automation_emit_event');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*outbox/i);
    expect(sql).not.toContain('jira.provider');
    expect(sql).toContain("'true'::jsonb");
    // Unlinked inbound applies onto the mirror link; the pull watermark
    // anchors the lookback; the dead mobile surface is gone.
    const mig = read('../prisma/migrations/9999992_jira_complete_sync/migration.sql');
    expect(mig).toContain("v_entity := 'jira_issue'");
    expect(mig).toContain("p_link.entity_type = 'jira_issue'");
    expect(mig).toContain('jira_pull_state_mark');
    expect(read('../../../db/sql/9999992_jira_complete_sync.sql')).toBe(mig);
    const svc = read('../src/integrations/external-integrations.service.ts');
    expect(svc).toContain('jiraPullLookbackMinutes');
    expect(svc).toContain('pull_deferred');
    expect(svc).not.toContain('pulledTotal < maxItems');
    expect(read('../src/integrations/jira-provider-ext.controller.ts'))
      .not.toContain('mobile-summary');
    const rest = read('../src/integrations/jira-rest.ts');
    expect(rest).not.toMatch(/\bfetch\s*\(/);
    expect(rest).not.toContain('process.env');
    expect(rest).not.toContain('comment?maxResults=100`');
  });
});
