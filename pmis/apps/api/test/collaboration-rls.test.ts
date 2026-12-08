import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeVideoFile } from './collaboration-media';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/** P-H5 / P-M13 / P-L12 / V2-1 (migration 9182): the 11 collaboration tables are closed to pmis_app by grants and row-level
 * security, a video comment is bound to a stored file the caller may see, and agent instructions and proposals are admin-only. */
const TABLES = ['collaboration_settings', 'canvas_documents', 'canvas_members', 'gallery_templates', 'chat_channels', 'chat_channel_members',
  'chat_channel_messages', 'call_sessions', 'video_comments', 'agent_definitions', 'agent_proposals'];
let db: PgClient;
let adminId: string;
let plainId: string;
let memberId: string;
let channelId: string;
let mediaRef: string;
let agentId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  plainId = (await makeUser(db)).id;
  memberId = (await makeUser(db)).id;
  mediaRef = await makeVideoFile(db, adminId);
  channelId = (await db.query(`INSERT INTO chat_channels (name, visibility, created_by) VALUES ($1, 'private', $2) RETURNING id`, [`rls-${Date.now()}`, adminId])).rows[0].id;
  await db.query(`INSERT INTO chat_channel_members (channel_id, user_id, role) VALUES ($1, $2, 'member')`, [channelId, memberId]);
  await db.query(`INSERT INTO chat_channel_messages (channel_id, author_id, body) VALUES ($1, $2, 'private hello')`, [channelId, memberId]);
  agentId = (await db.query(`INSERT INTO agent_definitions (name, instructions, enabled, created_by) VALUES ($1, 'secret instructions', false, $2) RETURNING id`, [`rls-agent-${Date.now()}`, adminId])).rows[0].id;
});
afterAll(async () => {
  await db.query(`DELETE FROM video_comments WHERE media_ref = $1`, [mediaRef]);
  await db.query(`DELETE FROM chat_channels WHERE id = $1`, [channelId]);
  await db.query(`DELETE FROM agent_definitions WHERE id = $1`, [agentId]);
  await db.end();
});

const asUser = async <T>(userId: string, fn: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, userId);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
};

describe('the collaboration tables are closed (P-H5, V2-1)', () => {
  it('row-level security is forced and pmis_app holds no privilege on any of them', async () => {
    const rows = await db.query(`SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`, [TABLES]);
    expect(rows.rows.length).toBe(TABLES.length);
    for (const r of rows.rows) expect(r, r.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
    for (const t of TABLES) {
      for (const p of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
        const r = await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [`public.${t}`, p]);
        expect(r.rows[0].ok, `${t} ${p}`).toBe(false);
      }
    }
  });

  it('a direct read as pmis_app is refused, and the channel policy shows a re-granted app role only its own channels', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, plainId);
      await db.query('SET LOCAL ROLE pmis_app');
      await expect(db.query('SELECT count(*) FROM chat_channel_messages')).rejects.toThrow(/permission denied/);
    } finally {
      await db.query('ROLLBACK');
    }
    for (const [userId, expected] of [[memberId, 1], [plainId, 0]] as const) {
      await db.query('BEGIN');
      try {
        await db.query('GRANT SELECT ON public.chat_channel_messages TO pmis_app');
        await beginAs(db, userId);
        await db.query('SET LOCAL ROLE pmis_app');
        const n = (await db.query('SELECT count(*)::int AS n FROM chat_channel_messages WHERE channel_id = $1', [channelId])).rows[0].n;
        expect(n).toBe(expected);
      } finally {
        await db.query('ROLLBACK');
      }
    }
  });

  it('the door still answers a member and refuses a stranger', async () => {
    const msgs = await asUser(memberId, async () => (await db.query('SELECT channel_messages($1::uuid) AS j', [channelId])).rows[0].j);
    expect(msgs.items.length).toBe(1);
    await expect(asUser(plainId, () => db.query('SELECT channel_messages($1::uuid) AS j', [channelId]))).rejects.toThrow(/action_forbidden/);
  });
});

describe('a video comment is bound to a file the caller may see (P-M13)', () => {
  it('refuses a made-up reference and a link, for an admin too', async () => {
    for (const ref of ['video-123', 'https://example.com/v.mp4', '00000000-0000-0000-0000-000000000000']) {
      await expect(asUser(adminId, () => db.query('SELECT video_comment_save($1::text, 1000, NULL, NULL, $2::text, NULL) AS j', [ref, 'x']))).rejects.toThrow(/not_found/);
      await expect(asUser(adminId, () => db.query('SELECT video_comment_list($1::text) AS j', [ref]))).rejects.toThrow(/not_found/);
    }
  });
  it('lets a System Admin comment on a stored file, and refuses a user without the region right', async () => {
    const saved = await asUser(adminId, async () => (await db.query('SELECT video_comment_save($1::text, 1500, NULL, NULL, $2::text, NULL) AS j', [mediaRef, 'frame ok'])).rows[0].j);
    expect(saved.media_ref).toBe(mediaRef);
    await expect(asUser(plainId, () => db.query('SELECT video_comment_save($1::text, 1500, NULL, NULL, $2::text, NULL) AS j', [mediaRef, 'nope']))).rejects.toThrow(/not_found/);
    await expect(asUser(plainId, () => db.query('SELECT video_comment_list($1::text) AS j', [mediaRef]))).rejects.toThrow(/not_found/);
  });
});

describe('agents: instructions and proposals are for a System Admin (P-L12)', () => {
  it('agent_list hides the instructions and proposals from a plain user, an admin sees them', async () => {
    const plain = await asUser(plainId, async () => (await db.query('SELECT agent_list() AS j')).rows[0].j);
    const mine = (plain.items as { id: string; instructions: string | null }[]).find((a) => a.id === agentId);
    expect(mine?.instructions).toBeNull();
    expect(plain.proposals).toEqual([]);
    const admin = await asUser(adminId, async () => (await db.query('SELECT agent_list() AS j')).rows[0].j);
    expect((admin.items as { id: string; instructions: string }[]).find((a) => a.id === agentId)?.instructions).toBe('secret instructions');
  });
  it('agent_proposal_create is refused for a plain user', async () => {
    await expect(asUser(plainId, () => db.query(`SELECT agent_proposal_create($1::uuid, 'Chase', '{}'::jsonb, 'why') AS j`, [agentId]))).rejects.toThrow(/action_forbidden/);
  });
});
