import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { DbDoorService } from '../platform/db-door';
import { StepUpService } from '../auth/step-up.service';
import { MessagesService, MessageThreadDto } from './messages.service';

const b64url = (min: number, max: number) => z.string().regex(new RegExp(`^[A-Za-z0-9_-]{${min},${max}}={0,2}$`));
const keySchema = b64url(40, 512);
const ciphertextSchema = b64url(1, 32768);
const envelopeSchema = z.object({ epk: b64url(40, 128), nonce: b64url(16, 32), wrapped: b64url(40, 128) }).strict();
const envelopesSchema = z.record(z.string(), envelopeSchema).refine((v) => Object.keys(v).length >= 1 && Object.keys(v).length <= 200);

const identitySchema = z.object({ identity_public_key: keySchema }).strict();
const backupSchema = z.object({ recovery_backup: b64url(1, 4096) }).strict();
const deleteIdentitySchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();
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
  constructor(private readonly db: DbCallService, private readonly door: DbDoorService, private readonly messages: MessagesService, private readonly stepUp: StepUpService) {}

  /** GET /messages/e2e/identity — my identity key (public), its fingerprint, and whether a recovery backup exists. */
  async identityGet(auth: AuthContext): Promise<E2eIdentity> {
    void auth;
    const rows = await this.db.rows<{ j: E2eIdentity }>(Prisma.sql`SELECT e2e_identity_json() AS j`);
    return rows[0]!.j;
  }

  /** POST /messages/e2e/identity */
  async identityCreate(auth: AuthContext, raw: unknown): Promise<E2eIdentity> {
    const b = parse(identitySchema, raw);
    await this.door.execute(Prisma.sql`SELECT e2e_identity_create(${b.identity_public_key}::text)`);
    return this.identityGet(auth);
  }

  /** POST /messages/e2e/identity/backup */
  async identityBackup(auth: AuthContext, raw: unknown): Promise<{ saved: boolean }> {
    const b = parse(backupSchema, raw);
    await this.door.execute(Prisma.sql`SELECT e2e_identity_backup(${b.recovery_backup}::text)`);
    return { saved: true };
  }

  /** GET /messages/e2e/identity/backup — my own sealed backup for restore; the server cannot open it. */
  async identityBackupGet(auth: AuthContext): Promise<{ has_recovery_backup: boolean; recovery_backup: string | null }> {
    void auth;
    const rows = await this.db.rows<{ j: { has_recovery_backup: boolean; recovery_backup: string | null } }>(
      Prisma.sql`SELECT e2e_identity_backup_json() AS j`);
    return rows[0]!.j;
  }

  /** DELETE /messages/e2e/identity — complete delete: identity, sealed backup and every device wiped (999801). Works while E2E is off; reason + step-up, audited, one outbox event. */
  async identityDelete(auth: AuthContext, raw: unknown): Promise<{ deleted: boolean; devices_deleted: number; has_identity: boolean }> {
    const b = parse(deleteIdentitySchema, raw);
    await this.stepUp.require(auth);
    const rows = await this.db.rows<{ j: { deleted: boolean; devices_deleted: number; has_identity: boolean } }>(
      Prisma.sql`SELECT e2e_identity_delete(${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  /** GET /messages/e2e/devices — my devices (fingerprints only; the keys themselves live in the directory read). */
  async devicesList(auth: AuthContext): Promise<E2eDeviceDto[]> {
    void auth;
    const rows = await this.db.rows<{ j: E2eDeviceDto[] }>(Prisma.sql`SELECT e2e_devices_json() AS j`);
    return rows[0]!.j;
  }

  /** POST /messages/e2e/devices */
  async deviceRegister(auth: AuthContext, raw: unknown): Promise<{ id: string }> {
    const b = parse(deviceSchema, raw);
    const rows = await this.db.rows<{ id: string }>(Prisma.sql`
      SELECT e2e_device_register(${b.device_public_key}::text, ${b.device_signing_public_key}::text, ${b.certificate}::text)::text AS id`);
    return { id: rows[0]!.id };
  }

  /** POST /messages/e2e/devices/:id/approve */
  async deviceApprove(auth: AuthContext, id: string): Promise<{ approved: boolean }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.door.execute(Prisma.sql`SELECT e2e_device_approve(${id}::uuid)`);
    return { approved: true };
  }

  /** POST /messages/e2e/devices/:id/revoke */
  async deviceRevoke(auth: AuthContext, id: string): Promise<{ revoked: boolean }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    await this.door.execute(Prisma.sql`SELECT e2e_device_revoke(${id}::uuid)`);
    return { revoked: true };
  }

  /** GET /messages/e2e/directory?user_ids=<uuid>,<uuid> — the pinned directory for people I share a thread with. */
  async directory(auth: AuthContext, userIds: string[]): Promise<{ users: E2eDirectoryUser[] }> {
    if (userIds.length < 1 || userIds.length > 50 || userIds.some((u) => !uuidSchema.safeParse(u).success)) {
      throw problems.badRequest('One to fifty people, each a user id.');
    }
    const r = await this.db.rows<{ j: { users: E2eDirectoryUser[] } }>(Prisma.sql`
      SELECT e2e_directory_json(ARRAY[${Prisma.join(userIds.map((u) => Prisma.sql`${u}::uuid`))}]::uuid[]) AS j`);
    return r[0]!.j;
  }

  /** POST /messages/threads/:id/e2e/upgrade */
  async threadUpgrade(auth: AuthContext, id: string): Promise<MessageThreadDto> {
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    await this.door.execute(Prisma.sql`SELECT e2e_thread_upgrade(${id}::uuid)`);
    return this.messages.get(auth, id);
  }

  /** POST /messages/threads/:id/e2e/keys — distribute a channel key version (a rotation is a fresh key at the next version). */
  async keyDistribute(auth: AuthContext, id: string, raw: unknown): Promise<{ version: number }> {
    const b = parse(distributeSchema, raw);
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    await this.door.execute(Prisma.sql`SELECT e2e_key_distribute(${id}::uuid, ${b.version}::int, ${JSON.stringify(b.envelopes)}::jsonb)`);
    return { version: b.version };
  }

  /** GET /messages/threads/:id/e2e/keys — the channel key versions of a thread (envelopes only; the keys stay on the devices). */
  async threadKeys(auth: AuthContext, id: string): Promise<{ versions: E2eChannelKeyDto[] }> {
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    const rows = await this.db.rows<{ j: E2eChannelKeyDto[] }>(Prisma.sql`SELECT e2e_thread_keys_json(${id}::uuid) AS j`);
    return { versions: rows[0]!.j };
  }

  /** POST /messages/threads/e2e — start an encrypted thread. */
  async startE2e(auth: AuthContext, raw: unknown): Promise<MessageThreadDto> {
    // The off door refuses before body shape: an empty envelope set while off is 403, not 422.
    const open = await this.db.rows<{ open: boolean }>(Prisma.sql`SELECT e2e_settings_open() AS open`);
    if (!open[0]?.open) throw problems.forbidden('action_forbidden', 'End-to-end encryption is off.');
    const b = parse(startE2eSchema, raw);
    const rows = await this.db.rows<{ id: string }>(Prisma.sql`
      SELECT e2e_msg_start(${b.thread_id}::uuid, ${b.to_user_id}::uuid, ${b.subject}::text, ${b.ciphertext}::text, ${b.key_version}::int,
        ${JSON.stringify(b.envelopes)}::jsonb)::text AS id`);
    return this.messages.get(auth, rows[0]!.id);
  }

  /** POST /messages/threads/:id/e2e/replies */
  async replyE2e(auth: AuthContext, id: string, raw: unknown): Promise<MessageThreadDto> {
    const b = parse(replyE2eSchema, raw);
    if (!(await this.messages.thread(auth, id))) throw problems.notFound();
    await this.db.rows(Prisma.sql`SELECT e2e_msg_reply(${id}::uuid, ${b.ciphertext}::text, ${b.key_version}::int)`);
    return this.messages.get(auth, id);
  }
}
