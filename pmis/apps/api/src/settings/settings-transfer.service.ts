import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { AccessService } from '../access/access.service';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  buildTransferFile, transferCountdownRemaining, transferPreviewHash, validateTransferEntries,
  TRANSFER_COUNTDOWN_SECONDS, TRANSFER_PREVIEW_TTL_SECONDS, TRANSFER_SCHEMA_VERSION,
  type TransferChange, type TransferEntry, type TransferFile, type TransferRejection,
} from './settings-transfer.redact';

const transferEntrySchema = z.object({
  key: z.string().trim().min(1).max(200),
  value: z.unknown(),
  scope: z.enum(['global', 'system', 'project', 'user']),
  scope_project: z.string().trim().max(120).nullable().optional(),
  scope_user: z.string().uuid().nullable().optional(),
}).strict();

const transferFileSchema = z.object({
  schema_version: z.number().int(),
  exported_at: z.string().optional(),
  exported_by: z.string().nullable().optional(),
  settings: z.array(transferEntrySchema).max(5000),
  excluded_device_rows: z.number().int().min(0).optional(),
}).strict();

const applySchema = z.object({
  preview_id: z.string().uuid(),
  reason: z.string().trim().min(3).max(1000),
  confirmed: z.literal(true),
}).strict();

interface ScopedRow { key: string; scope: string; scope_project: string | null; scope_user: string | null; value: unknown }
interface PreviewRow { id: string; actor_id: string; preview_hash: string; payload: { to_apply: TransferChange[]; rejected: TransferRejection[]; entries: TransferEntry[] }; keys_count: number; rejected_count: number; created_at: Date; expires_at: Date; used_at: Date | null }

/**
 * C1-11 (migration 10302): the full settings export/import (E3). The export covers every settings row —
 * the global `settings` table and the scoped rows of `settings_scoped` — as one versioned JSON file, with
 * secrets redacted to placeholders. The import checks the schema version first, then shows the dry-run
 * (what would change, what is refused and why) before anything is written, and applies only after the
 * server-side countdown: the apply step needs the validated preview of the same caller, unused, unexpired
 * and at least 10 seconds old. Each applied key is written with the reason and an audit row; a rejected key
 * never blocks the rest. Personal user/device scoped rows of other users are never exported.
 *
 * This is the full transfer. The Settings bundle page covers a fixed catalogue of settings with the same
 * dry-run and per-setting audit; the transfer covers the whole store, including the areas the bundle
 * excludes (export schedules, alert rules, number sequences, weight sets, SLA rules, holidays, register
 * columns, lists, custom registers, identity and the Security tab are settings rows here and travel with
 * the file; workflow definitions, documents and files are not settings and are not in the file).
 */
@Injectable()
export class SettingsTransferService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
  ) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'Only a System Admin imports settings.');
  }

  private async logTransfer(auth: AuthContext, direction: 'export' | 'import', keys: number, applied: number, rejected: number, reason: string | null): Promise<void> {
    await this.db.tx.$executeRaw(
      Prisma.sql`INSERT INTO public.settings_transfer_log (actor_id, direction, schema_version, keys_count, applied_count, rejected_count, reason) VALUES (${auth.user.id}::uuid, ${direction}::text, ${TRANSFER_SCHEMA_VERSION}::int, ${keys}::int, ${applied}::int, ${rejected}::int, ${reason}::text)`,
    );
  }

  private async auditKey(auth: AuthContext, action: string, key: string, after: Record<string, unknown>): Promise<void> {
    await this.db.tx.$executeRaw(
      Prisma.sql`INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, after) VALUES (${action}::text, 'setting'::text, ${key}::text, ${auth.user.id}::uuid, ${JSON.stringify(after)}::jsonb)`,
    );
  }

  /** GET /settings/transfer/export: the whole settings store as one versioned JSON file. */
  async exportTransfer(auth: AuthContext): Promise<TransferFile> {
    await this.access.requireAdmin('admin.settings', 'view');
    const globalRows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(Prisma.sql`SELECT key, value FROM public.settings ORDER BY key`);
    const scopedRows = await this.db.tx.$queryRaw<ScopedRow[]>(Prisma.sql`SELECT key, scope, scope_project, scope_user, value FROM public.settings_scoped ORDER BY key, scope`);
    const entries: TransferEntry[] = globalRows.map((r) => ({ key: r.key, value: r.value, scope: 'global' }));
    let excludedDevice = 0;
    for (const r of scopedRows) {
      if (r.scope === 'device') { excludedDevice += 1; continue; }
      if (r.scope === 'user' && r.scope_user !== auth.user.id) continue; // another person's rows never leave
      entries.push({ key: r.key, value: r.value, scope: r.scope as TransferEntry['scope'], scope_project: r.scope_project, scope_user: r.scope_user });
    }
    const file = buildTransferFile(entries, auth.user.id, excludedDevice);
    await this.logTransfer(auth, 'export', entries.length, entries.length, 0, null);
    await this.auditKey(auth, 'settings_transfer_export', 'settings', { keys: entries.length, excluded_device_rows: excludedDevice });
    return file;
  }

  private async knownKeys(): Promise<Map<string, unknown>> {
    const known = new Map<string, unknown>();
    const globalRows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(Prisma.sql`SELECT key, value FROM public.settings`);
    for (const r of globalRows) known.set(r.key, r.value);
    const scopedRows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(Prisma.sql`SELECT key, value FROM public.settings_scoped`);
    for (const r of scopedRows) if (!known.has(r.key)) known.set(r.key, r.value);
    return known;
  }

  /** POST /settings/transfer/import/validate: the dry-run. Writes nothing; returns the preview to confirm. */
  async validateImport(auth: AuthContext, raw: unknown): Promise<{ preview_id: string; preview_hash: string; countdown_seconds: number; validated_at: string; expires_at: string; to_apply: TransferChange[]; rejected: TransferRejection[] }> {
    await this.requireSystemAdmin();
    const file = parse(transferFileSchema, raw);
    if (file.schema_version !== TRANSFER_SCHEMA_VERSION) throw problems.validation([{ path: '/schema_version', code: 'invalid', message: `Unsupported settings file version ${file.schema_version}; this system reads version ${TRANSFER_SCHEMA_VERSION}.` }]);
    const known = await this.knownKeys();
    const { to_apply, rejected } = validateTransferEntries(file.settings, known);
    const hash = transferPreviewHash(to_apply, rejected);
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`INSERT INTO public.settings_transfer_previews (actor_id, preview_hash, payload, keys_count, rejected_count, expires_at) VALUES (${auth.user.id}::uuid, ${hash}::text, ${JSON.stringify({ to_apply, rejected, entries: file.settings })}::jsonb, ${file.settings.length}::int, ${rejected.length}::int, now() + (${TRANSFER_PREVIEW_TTL_SECONDS}::int || ' seconds')::interval) RETURNING id`);
    const preview = await this.db.tx.$queryRaw<{ created_at: Date | string; expires_at: Date | string }[]>(Prisma.sql`SELECT created_at, expires_at FROM public.settings_transfer_previews WHERE id = ${rows[0]!.id}::uuid`);
    return {
      preview_id: rows[0]!.id,
      preview_hash: hash,
      countdown_seconds: TRANSFER_COUNTDOWN_SECONDS,
      validated_at: new Date(preview[0]!.created_at).toISOString(),
      expires_at: new Date(preview[0]!.expires_at).toISOString(),
      to_apply,
      rejected,
    };
  }

  /** POST /settings/transfer/import/apply: applies exactly what was validated, after the countdown. */
  async applyImport(auth: AuthContext, raw: unknown): Promise<{ applied: { key: string; scope: string }[]; rejected: TransferRejection[]; preview_hash: string }> {
    await this.requireSystemAdmin();
    const b = parse(applySchema, raw);
    const rows = await this.db.tx.$queryRaw<PreviewRow[]>(Prisma.sql`SELECT id, actor_id, preview_hash, payload, keys_count, rejected_count, created_at, expires_at, used_at FROM public.settings_transfer_previews WHERE id = ${b.preview_id}::uuid`);
    const preview = rows[0];
    if (!preview) throw problems.notFound('That import preview does not exist.');
    if (preview.actor_id !== auth.user.id) throw problems.forbidden('action_forbidden', 'Only the person who validated the import may apply it.');
    if (preview.used_at) throw problems.validation([{ path: '/preview_id', code: 'invalid', message: 'This preview was already applied.' }]);
    if (new Date(preview.expires_at).getTime() < Date.now()) throw problems.validation([{ path: '/preview_id', code: 'invalid', message: 'This preview expired; validate the file again.' }]);
    const remaining = transferCountdownRemaining(preview.created_at);
    if (remaining > 0) throw problems.validation([{ path: '/preview_id', code: 'invalid', message: `Wait ${remaining} more second(s): the import applies only after the ${TRANSFER_COUNTDOWN_SECONDS}-second countdown.` }]);
    const known = await this.knownKeys();
    const rechecked = validateTransferEntries(preview.payload.entries, known);
    if (transferPreviewHash(rechecked.to_apply, rechecked.rejected) !== preview.preview_hash) throw problems.validation([{ path: '/preview_id', code: 'invalid', message: 'The settings changed since the preview; validate the file again.' }]);
    const applied: { key: string; scope: string }[] = [];
    for (const change of rechecked.to_apply) {
      if (change.scope === 'global') {
        await this.db.tx.$executeRaw(Prisma.sql`INSERT INTO public.settings (key, value, description, updated_by) VALUES (${change.key}::text, ${JSON.stringify(change.after)}::jsonb, NULL, ${auth.user.id}::uuid) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`);
      } else if (change.scope === 'system') {
        await this.db.tx.$executeRaw(Prisma.sql`DELETE FROM public.settings_scoped WHERE key = ${change.key}::text AND scope = 'system'`);
        await this.db.tx.$executeRaw(Prisma.sql`INSERT INTO public.settings_scoped (key, scope, value, updated_by) VALUES (${change.key}::text, 'system', ${JSON.stringify(change.after)}::jsonb, ${auth.user.id}::uuid)`);
      } else if (change.scope === 'project') {
        await this.db.tx.$executeRaw(Prisma.sql`DELETE FROM public.settings_scoped WHERE key = ${change.key}::text AND scope = 'project' AND scope_project = ${change.scope_project}::text`);
        await this.db.tx.$executeRaw(Prisma.sql`INSERT INTO public.settings_scoped (key, scope, scope_project, value, updated_by) VALUES (${change.key}::text, 'project', ${change.scope_project}::text, ${JSON.stringify(change.after)}::jsonb, ${auth.user.id}::uuid)`);
      } else {
        await this.db.tx.$executeRaw(Prisma.sql`DELETE FROM public.settings_scoped WHERE key = ${change.key}::text AND scope = 'user' AND scope_user = ${change.scope_user}::uuid`);
        await this.db.tx.$executeRaw(Prisma.sql`INSERT INTO public.settings_scoped (key, scope, scope_user, value, updated_by) VALUES (${change.key}::text, 'user', ${change.scope_user}::uuid, ${JSON.stringify(change.after)}::jsonb, ${auth.user.id}::uuid)`);
      }
      await this.auditKey(auth, 'settings_transfer_import', change.key, { before: change.before, after: change.after, reason: b.reason, scope: change.scope });
      applied.push({ key: change.key, scope: change.scope });
    }
    await this.db.tx.$executeRaw(Prisma.sql`UPDATE public.settings_transfer_previews SET used_at = now() WHERE id = ${preview.id}::uuid`);
    await this.logTransfer(auth, 'import', preview.keys_count, applied.length, rechecked.rejected.length, b.reason);
    return { applied, rejected: rechecked.rejected, preview_hash: preview.preview_hash };
  }

  /** GET /settings/transfer/log: the recent exports and imports. */
  async log(auth: AuthContext): Promise<{ items: { id: string; actor_id: string | null; direction: string; schema_version: number; keys_count: number; applied_count: number; rejected_count: number; reason: string | null; created_at: string }[] }> {
    await this.access.requireAdmin('admin.settings', 'view');
    const items = await this.db.tx.$queryRaw<{ id: string; actor_id: string | null; direction: string; schema_version: number; keys_count: number; applied_count: number; rejected_count: number; reason: string | null; created_at: string }[]>(
      Prisma.sql`SELECT id, actor_id, direction, schema_version, keys_count, applied_count, rejected_count, reason, created_at FROM public.settings_transfer_log ORDER BY created_at DESC LIMIT 100`,
    );
    return { items };
  }
}
