import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { MessagesService, MessageThreadDto } from './messages.service';

const b64url = (min: number, max: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${min},${max}}={0,2}$`));
const keySchema = b64url(40, 512);
const ciphertextSchema = b64url(1, 32768);
const envelopeSchema = z.object({ epk: b64url(40, 128), nonce: b64url(16, 32), wrapped: b64url(40, 128) }).strict();
const envelopesSchema = z.record(z.string(), envelopeSchema).refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 200);

const settingsValueSchema = z.object({
  enabled: z.boolean().optional(),
  default_for_new_threads: z.boolean().optional(),
  allow_plain_threads: z.boolean().optional(),
}).strict();
const settingsPutSchema = z.object({ reason: z.string().trim().min(3).max(1000), value: settingsValueSchema }).strict();
const identitySchema = z.object({ identity_public_key: keySchema }).strict();
const backupSchema = z.object({ recovery_backup: b64url(1, 4096) }).strict();
const deviceSchema = z.object({
  device_public_key: keySchema,
  device_signing_public_key: keySchema,
  certificate: b64url(40, 1024),
}).strict();
const distributeSchema = z.object({ version: z.number().int().min(1), envelopes: envelopesSchema }).strict();
const startE2eSchema = z.object({
  thread_id: z.guid(), // the client picks the thread id (a random uuid) so the first message can be encrypted under it
  to_user_id: z.guid(),
  subject: z.string().trim().min(1).max(200),
  ciphertext: ciphertextSchema,
  key_version: z.literal(1),
  envelopes: envelopesSchema,
}).strict();
const replyE2eSchema = z.object({ ciphertext: ciphertextSchema, key_version: z.number().int().min(1) }).strict();

export interface E2eSettingsState {
  enabled: boolean;
  default_for_new_threads: boolean;
  allow_plain_threads: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  can_edit: boolean;
}
export interface E2eIdentity {
  has_identity: boolean;
  identity_public_key: string | null;
  identity_fingerprint: string | null;
  has_recovery_backup: boolean;
  created_at: string | null;
}
export interface E2eDeviceDto {
  id: string;
  fingerprint: string;
  state: 'pending' | 'active' | 'revoked';
  created_at: string;
  approved_at: string | null;
  revoked_at: string | null;
}
export interface E2eDirectoryUser {
  user_id: string;
  identity_public_key: string;
  identity_fingerprint: string;
  devices: { id: string; device_public_key: string; device_signing_public_key: string; certificate: string; state: string; created_at: string }[];
}
export interface E2eChannelKeyDto { version: number; envelopes: Record<string, unknown>; created_at: string }

/**
 * Connect E2E encryption (migration 9631; design docs/spec/connect-e2e-trust-model.md as adopted in PR #3806).
 * The server is a relay and a key directory, never a reader: this service only ever sees public keys, certificates and
 * per-device envelopes. No private key is ever sent to the API, stored, or returned: identity creation takes the public
 * key only, the recovery backup is an opaque client-encrypted blob, and the directory read returns public keys only.
 * Every door refuses while connect.features.e2e is off (the database raises insufficient_privilege, mapped to 403).
 */
@Injectable()
export class E2eEncryptionService {
  constructor(private readonly db: DbService, private readonly access: AccessService, private readonly messages: MessagesService) {}

  /**
   * GET /settings/connect-e2e. Any signed-in user may read the state (the thread UI needs `enabled` to offer the
   * upgrade, and the settings page needs `can_edit` to know whether the switch is theirs to change); the database
   * still requires a signed-in actor, and only the write is admin-gated. Same shape as messaging.reactions (8067).
   */
  async settingsGet(_auth: AuthContext): Promise<E2eSettingsState> {
    void _auth;
    const r = await this.db.tx.$queryRaw<{ j: E2eSettingsState }[]>`SELECT e2e_settings_state() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/connect-e2e */
  async settingsPut(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<E2eSettingsState> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(settingsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: E2eSettingsState }[]>(Prisma.sql`
      SELECT admin_set_e2e_settings(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** GET /messages/e2e/identity — my identity key (public), its fingerprint, and whether a recovery backup exists. */
  async identityGet(auth: AuthContext): Promise<E2eIdentity> {
    const rows = await this.db.tx.$queryRaw<{ identity_public_key: string; fingerprint: string; has_recovery_backup: boolean; created_at: Date }[]>`
      SELECT identity_public_key, left(md5(identity_public_key), 16) AS fingerprint,
             (recovery_backup IS NOT NULL) AS has_recovery_backup, created_at
      FROM e2e_identity_keys WHERE user_id = ${auth.user.id}::uuid`;
    const row = rows[0];
    if (!row) return { has_identity: false, identity_public_key: null, identity_fingerprint: null, has_recovery_backup: false, created_at: null };
    return {
      has_identity: true,
      identity_public_key: row.identity_public_key,
      identity_fingerprint: row.fingerprint,
      has_recovery_backup: row.has_recovery_backup,
      created_at: row.created_at.toISOString(),
    };
  }

  /** POST /messages/e2e/identity */
  async identityCreate(auth: AuthContext, raw: unknown): Promise<E2eIdentity> {
    const b = parse(identitySchema, raw);
    await this.db.tx.$executeRaw`SELECT e2e_identity_create(${b.identity_public_key}::text)`;
    return this.identityGet(auth);
  }

  /** POST /messages/e2e/identity/backup */
  async identityBackup(auth: AuthContext, raw: unknown): Promise<{ saved: boolean }> {
    const b = parse(backupSchema, raw);
    await this.db.tx.$executeRaw`SELECT e2e_identity_backup(${b.recovery_backup}::text)`;
    return { saved: true };
  }

  /** GET /messages/e2e/devices — my devices (fingerprints only; the keys themselves live in the directory read). */
  async devicesList(auth: AuthContext): Promise<E2eDeviceDto[]> {
    const rows = await this.db.tx.$queryRaw<{ id: string; fingerprint: string; state: string; created_at: Date; approved_at: Date | null; revoked_at: Date | null }[]>`
      SELECT id::text AS id, left(md5(device_public_key), 16) AS fingerprint, state, created_at, approved_at, revoked_at
      FROM e2e_devices WHERE user_id = ${auth.user.id}::uuid ORDER BY created_at`;
    return rows.map((r) => ({
      id: r.id,
      fingerprint: r.fingerprint,
      state: r.state as E2eDeviceDto['state'],
      created_at: r.created_at.toISOString(),
      approved_at: r.approved_at?.toISOString() ?? null,
      revoked_at: r.revoked_at?.toISOString() ?? null,
    }));
  }

  /** POST /messages/e2e/devices */
  async deviceRegister(auth: AuthContext, raw: unknown): Promise<{ id: string }> {
    const b = parse(deviceSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>`
      SELECT e2e_device_register(${b.device_public_key}::text, ${b.device_signing_public_key}::text, ${b.certificate}::text)::text AS id`;
    return { id: rows[0]!.id };
  }

  /** POST /messages/e2e/devices/:id/approve */
  async deviceApprove(auth: AuthContext, id: string): Promise<{ approved: boolean }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT e2e_device_approve(${id}::uuid)`;
    return { approved: true };
  }

  /** POST /messages/e2e/devices/:id/revoke */
  async deviceRevoke(auth: AuthContext, id: string): Promise<{ revoked: boolean }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT e2e_device_revoke(${id}::uuid)`;
    return { revoked: true };
  }

  /** GET /messages/e2e/directory?user_ids=<uuid>,<uuid> — the pinned directory for people I share a thread with. */
  async directory(auth: AuthContext, userIds: string[]): Promise<{ users: E2eDirectoryUser[] }> {
    if (userIds.length < 1 || userIds.length > 50 || userIds.some((u) => !uuidSchema.safeParse(u).success)) {
      throw problems.badRequest('One to fifty people, each a user id.');
    }
    const r = await this.db.tx.$queryRaw<{ j: { users: E2eDirectoryUser[] } }[]>(Prisma.sql`
      SELECT e2e_directory_json(ARRAY[${Prisma.join(userIds.map((u) => Prisma.sql`${u}::uuid`))}]::uuid[]) AS j`);
    return r[0]!.j;
  }

  /** POST /messages/threads/:id/e2e/upgrade */
  async threadUpgrade(auth: AuthContext, id: string): Promise<MessageThreadDto> {
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT e2e_thread_upgrade(${id}::uuid)`;
    return this.messages.get(auth, id);
  }

  /** POST /messages/threads/:id/e2e/keys — distribute a channel key version (a rotation is a fresh key at the next version). */
  async keyDistribute(auth: AuthContext, id: string, raw: unknown): Promise<{ version: number }> {
    const b = parse(distributeSchema, raw);
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT e2e_key_distribute(${id}::uuid, ${b.version}::int, ${JSON.stringify(b.envelopes)}::jsonb)`;
    return { version: b.version };
  }

  /** GET /messages/threads/:id/e2e/keys — the channel key versions of a thread (envelopes only; the keys stay on the devices). */
  async threadKeys(auth: AuthContext, id: string): Promise<{ versions: E2eChannelKeyDto[] }> {
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ version: number; envelopes: Record<string, unknown>; created_at: Date }[]>`
      SELECT version, envelopes, created_at FROM e2e_channel_keys WHERE thread_id = ${id}::uuid ORDER BY version DESC`;
    return { versions: rows.map((r) => ({ version: r.version, envelopes: r.envelopes, created_at: r.created_at.toISOString() })) };
  }

  /** POST /messages/threads/e2e — start an encrypted thread. */
  async startE2e(auth: AuthContext, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(startE2eSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT e2e_msg_start(${b.thread_id}::uuid, ${b.to_user_id}::uuid, ${b.subject}::text, ${b.ciphertext}::text, ${b.key_version}::int,
        ${JSON.stringify(b.envelopes)}::jsonb)::text AS id`);
    return this.messages.get(auth, rows[0]!.id);
  }

  /** POST /messages/threads/:id/e2e/replies */
  async replyE2e(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(replyE2eSchema, raw);
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    await this.db.tx.$executeRaw`SELECT e2e_msg_reply(${id}::uuid, ${b.ciphertext}::text, ${b.key_version}::int)`;
    return this.messages.get(auth, id);
  }
}
