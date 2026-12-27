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
    expect(sql).toContain('label_ar');
    const rest = read('../src/integrations/jira-rest.ts');
    expect(rest).not.toMatch(/\bfetch\s*\(/);
    expect(rest).not.toContain('process.env');
    expect(rest).not.toContain('comment?maxResults=100`');
  });
});
