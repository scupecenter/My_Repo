import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, startApp, superDb } from './helpers';
import { makeVideoFile } from './collaboration-media';

/** FT-35/36/37/40/41/44 (migration 8060): collaboration lane; calls + agents off by default, agents proposal-only. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const reason = 'collaboration lane test';

describe('collaboration lane (8060)', () => {
  it('settings: internal features on, calls and autonomous agents off by default', async () => {
    const { api } = await adminApi(app, db);
    const res = await api.call('get', '/collaboration/settings');
    expect(res.status).toBe(200);
    const items = res.body.items as Record<string, unknown>[];
    const byKey = new Map(items.map((i) => [i.key as string, i.enabled as boolean]));
    expect(byKey.get('canvas')).toBe(true);
    expect(byKey.get('template_gallery')).toBe(true);
    expect(byKey.get('chat_channels')).toBe(true);
    expect(byKey.get('video_comments')).toBe(true);
    expect(byKey.get('calls')).toBe(false);
    expect(byKey.get('autonomous_agents')).toBe(false);
  });

  it('FT-36/37: mind map and whiteboard save, list and version-conflict', async () => {
    const { api } = await adminApi(app, db);
    const mm = await api.call('post', '/collaboration/canvas', {
      kind: 'mind_map', title: 'Rollout plan',
      document: { nodes: [{ id: 'root', label: 'Rollout' }, { id: 'a', label: 'Sites' }], edges: [{ from: 'root', to: 'a' }] },
      visibility: 'private', reason,
    }, { 'If-Match': '*' });
    expect(mm.status).toBe(201);
    const wb = await api.call('post', '/collaboration/canvas', {
      kind: 'whiteboard', title: 'Workshop',
      document: { shapes: [{ id: 's1', type: 'sticky', text: 'Risk' }], connectors: [] },
      visibility: 'private', reason,
    }, { 'If-Match': '*' });
    expect(wb.status).toBe(201);
    const list = await api.call('get', '/collaboration/canvas');
    const ids = (list.body.items as Record<string, unknown>[]).map((i) => i.id);
    expect(ids).toContain((mm.body as Record<string, unknown>).id);
    expect(ids).toContain((wb.body as Record<string, unknown>).id);
    const stale = await api.call('put', `/collaboration/canvas/${(mm.body as Record<string, unknown>).id}`, {
      kind: 'mind_map', title: 'Rollout plan v2', document: { nodes: [], edges: [] }, visibility: 'private', reason,
    }, { 'If-Match': '"99"' });
    expect(stale.status).toBe(409);
  });

  it('FT-40: gallery template publishes and instantiates a payload copy', async () => {
    const { api } = await adminApi(app, db);
    const tpl = await api.call('post', '/collaboration/gallery', {
      kind: 'register', title: 'Snag starter', description: 'Starter snag register', category: 'quality',
      tags: ['snag'], payload: { columns: ['title', 'status'] }, published: true, reason,
    }, { 'If-Match': '*' });
    expect(tpl.status).toBe(201);
    const id = (tpl.body as Record<string, unknown>).id as string;
    const inst = await api.call('post', `/collaboration/gallery/${id}/instantiate`, { reason });
    expect(inst.status).toBe(200);
    expect((inst.body.payload as Record<string, unknown>).columns).toEqual(['title', 'status']);
    const row = await db.query('SELECT use_count FROM gallery_templates WHERE id = $1', [id]);
    expect(row.rows[0].use_count).toBe(1);
  });

  it('FT-41: channel + threaded message; call refused while calls switch is off', async () => {
    const { api } = await adminApi(app, db);
    const name = `lane-d-${Date.now()}`;
    const ch = await api.call('post', '/collaboration/channels', { name, topic: 'coordination', visibility: 'public', reason });
    expect(ch.status).toBe(201);
    const channelId = (ch.body as Record<string, unknown>).id as string;
    const msg = await api.call('post', `/collaboration/channels/${channelId}/messages`, { body: 'hello channel' });
    expect(msg.status).toBe(201);
    const reply = await api.call('post', `/collaboration/channels/${channelId}/messages`, {
      body: 'threaded reply', parent_id: (msg.body as Record<string, unknown>).id,
    });
    expect(reply.status).toBe(201);
    const msgs = await api.call('get', `/collaboration/channels/${channelId}/messages`);
    expect((msgs.body.items as unknown[]).length).toBeGreaterThanOrEqual(2);
    const call = await api.call('post', `/collaboration/channels/${channelId}/calls`, { provider: 'external', reason });
    expect(call.status).toBe(409);
  });

  it('FT-44: timestamped frame-pinned video comment resolves', async () => {
    const { api, admin } = await adminApi(app, db);
    const mediaRef = await makeVideoFile(db, admin.user.id);
    const c = await api.call('post', '/collaboration/video-comments', {
      media_ref: mediaRef, timestamp_ms: 12500, pin_x: 0.25, pin_y: 0.75, body: 'Check this frame',
    });
    expect(c.status).toBe(201);
    const id = (c.body as Record<string, unknown>).id as string;
    const list = await api.call('get', `/collaboration/video-comments?media_ref=${encodeURIComponent(mediaRef)}`);
    expect((list.body.items as Record<string, unknown>[]).some((i) => i.id === id && i.timestamp_ms === 12500)).toBe(true);
    const resolved = await api.call('post', `/collaboration/video-comments/${id}/resolve`, { resolved: true, reason });
    expect(resolved.status).toBe(200);
    expect(resolved.body.resolved).toBe(true);
  });

  it('FT-35: agent cannot enable while master switch is off; proposal flow executes nothing', async () => {
    const { api } = await adminApi(app, db);
    const name = `triage-${Date.now()}`;
    const refused = await api.call('post', '/collaboration/agents', {
      name, description: 'triage', trigger_kind: 'manual', instructions: 'propose only', enabled: true, reason,
    }, { 'If-Match': '*' });
    expect(refused.status).toBe(409);
    const agent = await api.call('post', '/collaboration/agents', {
      name, description: 'triage', trigger_kind: 'manual', instructions: 'propose only', enabled: false, reason,
    }, { 'If-Match': '*' });
    expect(agent.status).toBe(201);
    const agentId = (agent.body as Record<string, unknown>).id as string;
    // Proposal refused while the master switch is off.
    const early = await api.call('post', `/collaboration/agents/${agentId}/proposals`, { title: 'Chase overdue', action: {}, rationale: 'test' });
    expect(early.status).toBe(409);
    // Admin enables the master switch, then the agent, then a proposal can be created and decided.
    expect((await api.call('put', '/collaboration/settings/autonomous_agents', { enabled: true, reason })).status).toBe(200);
    try {
      const on = await api.call('put', `/collaboration/agents/${agentId}`, {
        name, description: 'triage', trigger_kind: 'manual', instructions: 'propose only', enabled: true, reason,
      }, { 'If-Match': `"${(agent.body as Record<string, unknown>).version}"` });
      expect(on.status).toBe(200);
      const proposal = await api.call('post', `/collaboration/agents/${agentId}/proposals`, {
        title: 'Chase overdue', action: { kind: 'notify' }, rationale: 'test',
      });
      expect(proposal.status).toBe(201);
      const proposalId = (proposal.body as Record<string, unknown>).id as string;
      const decided = await api.call('post', `/collaboration/proposals/${proposalId}/decide`, { decision: 'approved', reason });
      expect(decided.status).toBe(200);
      expect(decided.body.status).toBe('approved');
      expect(decided.body.executed).toBe(false);
      const again = await api.call('post', `/collaboration/proposals/${proposalId}/decide`, { decision: 'rejected', reason });
      expect(again.status).toBe(409);
    } finally {
      // Restore the safe default: switching the master off also disables every agent.
      expect((await api.call('put', '/collaboration/settings/autonomous_agents', { enabled: false, reason })).status).toBe(200);
    }
    const row = await db.query('SELECT enabled FROM agent_definitions WHERE id = $1', [agentId]);
    expect(row.rows[0].enabled).toBe(false);
  });
});
