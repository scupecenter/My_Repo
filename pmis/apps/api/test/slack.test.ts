import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, adminApi, startApp, superDb } from './helpers';
import { buildUnfurlBlocks, parseTaskUrl, verifySlackSignature } from '../src/integrations/slack.service';
import type { TaskSummaryDto } from '../src/workflow/task-view.service';

/** Contract 0.15.4268 (migration 4268): native Slack app — task unfurl + create-from-message + channel posting. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const SECRET = 'ft18-test-signing-secret';
const sign = (ts: string, raw: string): string => `v0=${createHmac('sha256', SECRET).update(`v0:${ts}:${raw}`).digest('hex')}`;

const taskDto = (): TaskSummaryDto => ({
  id: '11111111-1111-1111-1111-111111111111', site_id: '22222222-2222-2222-2222-222222222222', site_code: 'S1', region_id: 5,
  task_code: 'T1', name_en: 'Pour concrete', name_ar: null, stage_code: 'ST1', stream_code: null, workflow_version: 1,
  is_milestone_task: false, state: 'open', current_level: 1, levels_required: 1, planned_date: '2026-12-10', actual_date: null,
  sla: { code: null, min_wd: null, max_wd: null, start_event: null, start_date: null, elapsed_wd: null, due_date: '2026-12-12', colour: 'green', rule_id: null, rule_set_version: null },
} as unknown as TaskSummaryDto);

describe('slack request verification', () => {
  it('accepts a fresh valid signature and rejects stale, wrong and tampered ones', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const raw = Buffer.from('{"type":"event_callback"}', 'utf8');
    expect(verifySlackSignature(SECRET, ts, sign(ts, raw.toString('utf8')), raw)).toBe(true);
    expect(verifySlackSignature(SECRET, ts, sign(ts, raw.toString('utf8')), Buffer.from('{"type":"other"}', 'utf8'))).toBe(false);
    expect(verifySlackSignature('other-secret', ts, sign(ts, raw.toString('utf8')), raw)).toBe(false);
    expect(verifySlackSignature(SECRET, String(Math.floor(Date.now() / 1000) - 600), sign(ts, raw.toString('utf8')), raw)).toBe(false);
    expect(verifySlackSignature(SECRET, undefined, sign(ts, raw.toString('utf8')), raw)).toBe(false);
  });

  it('parses task links and builds the unfurl card', () => {
    expect(parseTaskUrl('https://pmis.example/tasks/11111111-1111-1111-1111-111111111111')).toBe('11111111-1111-1111-1111-111111111111');
    expect(parseTaskUrl('https://pmis.example/tasks/11111111-1111-1111-1111-111111111111?x=1')).toBe('11111111-1111-1111-1111-111111111111');
    expect(parseTaskUrl('https://pmis.example/registers/issues/records/11111111-1111-1111-1111-111111111111')).toBeNull();
    expect(parseTaskUrl('not a url')).toBeNull();
    const blocks = buildUnfurlBlocks(taskDto(), 'https://pmis.example');
    const text = JSON.stringify(blocks);
    expect(text).toContain('Pour concrete');
    expect(text).toContain('2026-12-12');
    expect(text).toContain('slack_assign_to_me');
    expect(text).toContain('/tasks/11111111-1111-1111-1111-111111111111');
  });
});

describe('slack endpoints', () => {
  it('answers URL verification, refuses unsigned and unknown-team events, and guards the admin doors', async () => {
    const anon = new Api(app);
    expect((await anon.raw('get', '/settings/integrations/slack')).status).toBe(401);
    const challenge = await anon.call('post', '/integrations/slack/events', { type: 'url_verification', team_id: 'T-NONE', challenge: 'abc123' });
    expect(challenge.status).toBe(200);
    expect(challenge.body.challenge).toBe('abc123');
    const unknown = await anon.call('post', '/integrations/slack/events', { type: 'event_callback', team_id: 'T-NONE', event: { type: 'link_shared' } });
    expect(unknown.status).toBe(401);

    // a registered workspace: a bad signature is refused, a good one is accepted (unlinked user unfurls nothing)
    const { api } = await adminApi(app, db);
    const cols = await db.query(
      `SELECT register_key, code FROM register_fields WHERE field_type IN ('text', 'long_text') AND NOT required AND NOT derived ORDER BY register_key, code LIMIT 4`,
    );
    const byKey = new Map<string, string[]>();
    for (const row of cols.rows as { register_key: string; code: string }[]) {
      const list = byKey.get(row.register_key) ?? [];
      list.push(row.code);
      byKey.set(row.register_key, list);
    }
    let registerKey = '';
    let title = '';
    let bodyCol = '';
    for (const [key, codes] of byKey) if (codes.length >= 2) { registerKey = key; title = codes[0]!; bodyCol = codes[1]!; break; }
    expect(registerKey).not.toBe('');
    const bad = await api.call('post', '/settings/integrations/slack', {
      team_id: 'T-FT18', team_name: 'FT-18 test', bot_token: 'xoxb-test', signing_secret: SECRET,
      default_register_key: registerKey, title_column: title, body_column: bodyCol, enabled: true, reason: 'test workspace',
    });
    expect(bad.status).toBe(200);
    const list = await api.call('get', '/settings/integrations/slack');
    expect(JSON.stringify(list.body)).not.toContain('xoxb-test');
    expect(JSON.stringify(list.body)).not.toContain(SECRET);

    const ts = String(Math.floor(Date.now() / 1000));
    const payload = JSON.stringify({ type: 'event_callback', team_id: 'T-FT18', event: { type: 'link_shared', channel: 'C1', message_ts: '1.2', user: 'U-NONE', links: [{ url: 'https://pmis.example/tasks/11111111-1111-1111-1111-111111111111' }] } });
    const badSig = await anon.raw('post', '/integrations/slack/events').set('Content-Type', 'application/json').set('X-Slack-Signature', 'v0=bad').set('X-Slack-Request-Timestamp', ts).send(payload);
    expect(badSig.status).toBe(401);
    const good = await anon.raw('post', '/integrations/slack/events').set('Content-Type', 'application/json').set('X-Slack-Signature', sign(ts, payload)).set('X-Slack-Request-Timestamp', ts).send(payload);
    expect(good.status).toBe(200);
    expect(good.body.unfurled).toBe(0);
  });
});
