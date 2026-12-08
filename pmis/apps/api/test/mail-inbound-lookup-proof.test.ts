import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';

/** Migration 4267: mail_inbound_lookup is a pre-auth door (the receive flow has no signed-in caller). In-database proof that it returns nothing without the exact local part and token hash. */
let db: PgClient;
let addressId: string;
const hash = 'ab'.repeat(32);
const lookup = async (part: string | null, h: string | null) => (await db.query('SELECT mail_inbound_lookup($1::text, $2::text) AS r', [part, h])).rows[0].r as { id: string; local_part: string } | null;

beforeAll(async () => {
  db = await superDb();
  const owner = await makeUser(db, { status: 'active' });
  const reg = (await db.query('SELECT register_key FROM register_definitions ORDER BY register_key LIMIT 1')).rows[0].register_key as string;
  const r = await db.query(
    `INSERT INTO mail_inbound_addresses (register_key, local_part, title_column, body_column, token_hash, enabled, owner_id)
     VALUES ($1, 'proof-inbox', 'title', 'body', $2, false, $3) RETURNING id`,
    [reg, hash, owner.id],
  );
  addressId = r.rows[0].id as string;
});
afterAll(async () => {
  await db.query('DELETE FROM mail_inbound_addresses WHERE id = $1', [addressId]);
  await db.end();
});

describe('mail_inbound_lookup: pre-auth proof', () => {
  it('answers NULL for an empty, malformed or unknown hash', async () => {
    for (const h of [null, '', 'x', 'g'.repeat(64), 'a'.repeat(63), 'cd'.repeat(32)]) expect(await lookup('proof-inbox', h), String(h)).toBeNull();
  });

  it('answers NULL for the right hash on a wrong or empty local part, and for a right local part with another valid hash', async () => {
    expect(await lookup('other-inbox', hash)).toBeNull();
    expect(await lookup('', hash)).toBeNull();
    expect(await lookup(null, hash)).toBeNull();
    expect(await lookup('proof-inbox', 'cd'.repeat(32))).toBeNull();
  });

  it('returns the address only for the exact pair (the API checks the enabled flag it carries)', async () => {
    const r = await lookup('Proof-Inbox', hash);
    expect(r).toMatchObject({ id: addressId, local_part: 'proof-inbox' });
    expect(Object.keys(r as object)).not.toContain('token_hash');
  });
});
