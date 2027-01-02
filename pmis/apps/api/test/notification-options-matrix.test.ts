import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';

/**
 * Migration 9623: the notification policy matrix gains the six channels sms, whatsapp, telegram, web_push, webhook and
 * chat. All six are off by default (catalogue defaults false; a stored row keeps them false unless the admin switches
 * one on), in_app/email keep working as before, and the mandatory lock still covers only the two channels a mandatory
 * type has on by default. The gate on the notifications table still enforces in_app/email rows only (NotifyChannel);
 * the six new channels are enforced by the routing decision and their transports. Every test restores the policy.
 */
const ALL = ['in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] as const;
let db: PgClient;
let saved: { had: boolean; value: unknown };

async function setPolicy(p: Record<string, unknown>): Promise<void> {
  const v = JSON.stringify({ version: 0, ...p });
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('notifications.policy', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [v],
  );
}

beforeAll(async () => {
  db = await superDb();
  const r = await db.query(`SELECT value FROM settings WHERE key = 'notifications.policy'`);
  saved = { had: r.rowCount === 1, value: r.rows[0]?.value };
});

afterAll(async () => {
  if (saved.had) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'notifications.policy'`, [JSON.stringify(saved.value)]);
  else await db.query(`DELETE FROM settings WHERE key = 'notifications.policy'`);
  await db.end();
});

describe('the options matrix (migration 9623)', () => {
  it('the catalogue defaults every type to all eight channels, the six new ones off', async () => {
    const rows = (await db.query(`SELECT notif_catalogue() AS c`)).rows[0].c as {
      code: string;
      default_channels: Record<string, boolean>;
    }[];
    expect(rows.length).toBeGreaterThan(0);
    for (const t of rows) {
      expect(Object.keys(t.default_channels).sort()).toEqual([...ALL].sort());
      expect(t.default_channels.in_app).toBe(true);
      for (const ch of ['sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'] as const) {
        expect(t.default_channels[ch]).toBe(false);
      }
    }
  });

  it('the policy view round-trips a stored row with all eight channels', async () => {
    const stored = {
      version: 0,
      matrix: [
        {
          type_code: 'task_rejected',
          channels: { in_app: true, email: false, sms: true, whatsapp: true, telegram: false, web_push: false, webhook: true, chat: true },
          cells: [],
        },
      ],
    };
    const view = (await db.query(`SELECT notif_policy_view($1::jsonb) AS v`, [JSON.stringify(stored)])).rows[0].v as {
      matrix: { type_code: string; channels: Record<string, boolean> }[];
    };
    const row = view.matrix.find((m) => m.type_code === 'task_rejected');
    expect(row?.channels).toEqual({ in_app: true, email: false, sms: true, whatsapp: true, telegram: false, web_push: false, webhook: true, chat: true });
  });

  it('a stored row with a new channel on does not break the in-app gate or the e-mail decision', async () => {
    const u = await makeUser(db, { status: 'active' });
    await setPolicy({ matrix: [{ type_code: 'task_rejected', channels: { in_app: true, email: true, sms: true, whatsapp: false, telegram: false, web_push: false, webhook: false, chat: false }, cells: [] }] });
    await db.query(`SELECT public.notify_one($1, 'task_rejected', 'loud')`, [u.id]);
    const n = (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'task_rejected'`, [u.id])).rows[0].n as number;
    expect(n).toBe(1);
    expect((await db.query(`SELECT notif_policy_email('task_rejected') AS e`)).rows[0]).toEqual({ e: true });
    await setPolicy({});
  });

  it('the save function accepts the eight channels and keeps them in the stored row', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.admin_set_notification_policy(jsonb,text,integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain(`'in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat'`);
    expect(def).toContain(`'sms', coalesce((row_ -> 'channels' ->> 'sms')::boolean, false)`);
    expect(def).toContain(`'chat', coalesce((row_ -> 'channels' ->> 'chat')::boolean, false)`);
    // ARC-03: notif_catalogue() reads cat_enum_item; assert on the document.
    const cat = (await db.query(`SELECT notif_catalogue() AS c`)).rows[0].c as {
      default_channels?: Record<string, boolean>;
    }[];
    expect(cat.length).toBeGreaterThan(0);
    for (const row of cat) {
      for (const ch of ['sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat']) {
        expect(row.default_channels?.[ch] ?? false, ch).toBe(false);
      }
    }
  });

  it('the catalogue rows expiry_radar and the digests exist with every extra channel off (12225)', async () => {
    const rows = (await db.query(`SELECT notif_catalogue() AS c`)).rows[0].c as {
      code: string; kind: string; mandatory: boolean; default_channels: Record<string, boolean>;
    }[];
    for (const code of ['expiry_radar', 'daily_digest', 'weekly_digest', 'approval_digest']) {
      const row = rows.find((t) => t.code === code);
      expect(row, code).toBeTruthy();
      expect(row?.kind).toBe(code);
      expect(row?.mandatory).toBe(false);
      expect(row?.default_channels).toMatchObject({ in_app: true, email: false, sms: false, whatsapp: false, telegram: false, web_push: false, webhook: false, chat: false });
    }
  });

  it('the sealed transport store activates from settings only (12225+12412)', async () => {
    const rows = (await db.query(
      `SELECT channel, enabled, config, secret_enc IS NOT NULL AS has_secret FROM notification_transport_settings ORDER BY channel`,
    )).rows as { channel: string; enabled: boolean; config: Record<string, unknown>; has_secret: boolean }[];
    expect(rows.map((r) => r.channel)).toEqual(['smtp', 'vapid']);
    // Parallel suites share this database and may have a channel switched on in Settings;
    // the invariant is the settings-only gate and that the sealed secret never surfaces.
    for (const r of rows) {
      const j = (await db.query(`SELECT notification_transport_json($1) AS j`, [r.channel])).rows[0].j as Record<string, unknown>;
      expect(j.effective_enabled).toBe(r.enabled);
      expect(j.has_secret).toBe(r.has_secret);
      expect(j.activation_gate).toBe('settings');
      expect(j).not.toHaveProperty('secret_enc');
    }
  });
});
