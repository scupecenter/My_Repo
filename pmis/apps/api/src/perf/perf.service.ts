import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { ProblemException } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { Prisma } from '../generated/prisma/client';
import {
  PERF_DEFAULTS, PERF_ITEMS, PERF_OPS, PERF_OUT_OF_SCOPE, PERF_SCOPES, PERF_SETTINGS_KEY,
  effectivePerfSettings, perfDebouncePlan, perfDedupeKey, perfImagePlan, perfSkeletonPlan,
  resolvePerfSettings, type PerfSettings,
} from './perf.rules';

const settingsValue = z.object({
  dedupeGet: z.boolean().optional(),
  searchDebounceMs: z.number().int().min(0).max(2000).optional(),
  filterDebounceMs: z.number().int().min(0).max(2000).optional(),
  skeletonRows: z.number().int().min(1).max(20).optional(),
  skeletonCards: z.number().int().min(1).max(12).optional(),
  skeletonRowHeightPx: z.number().int().min(24).max(160).optional(),
  skeletonCardHeightPx: z.number().int().min(48).max(320).optional(),
  imageFormats: z.array(z.enum(['avif', 'webp'])).min(1).max(2).optional(),
  imageWidths: z.array(z.number().int().min(16).max(3840)).min(1).max(12).optional(),
  imageSizes: z.string().trim().min(1).max(300).optional(),
  lazyNonCriticalImages: z.boolean().optional(),
}).strict();
const settingsSave = z.object({
  scope: z.enum(PERF_SCOPES), scopeId: z.string().max(128).default(''),
  value: settingsValue, reason: z.string().trim().min(3).max(1000),
}).strict();
const settingsRollback = z.object({
  scope: z.enum(PERF_SCOPES), scopeId: z.string().max(128).default(''),
  toVersion: z.number().int().min(1), reason: z.string().trim().min(3).max(1000),
}).strict();
const planBody = z.object({
  op: z.enum(['dedupe-key', 'debounce-plan', 'skeleton-plan', 'image-plan']),
  body: z.record(z.string(), z.unknown()).default({}),
}).strict();

interface Resolved { key: string; project: string | null; layers: Array<{ scope: string; scope_id: string; value: Record<string, unknown>; version: number }>; found: boolean }

/**
 * Persisted safe-performance surface (PERF-20261213-08/09/10): hierarchical
 * stored settings (global -> tenant -> project -> role -> user) in the one
 * existing settings store, read at boot by every signed-in person and edited
 * only through the real permission grid. Scope is server-derived in the
 * database doors; a body carrying scope/permissions/user fields is rejected
 * by the strict schemas and never trusted. No new table, no parallel engine.
 */
@Injectable()
export class PerfService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
    return rows[0]!.r;
  }

  private async resolved(project?: string | null): Promise<Resolved> {
    return this.one<Resolved>(Prisma.sql`SELECT perf_settings_resolve(${project ?? null}::text) AS r`);
  }

  /** Effective settings for the caller: any signed-in person may read them (the client applies them at boot). */
  async getSettings(_auth: AuthContext, project?: string) {
    const resolved = await this.resolved(project ?? null);
    const settings = effectivePerfSettings(resolved.layers ?? []);
    return {
      items: PERF_ITEMS, settingsKey: PERF_SETTINGS_KEY, settings,
      defaults: PERF_DEFAULTS, layers: resolved.layers ?? [],
      scopes: PERF_SCOPES, operations: PERF_OPS, outOfScope: PERF_OUT_OF_SCOPE,
    };
  }

  async saveSettings(auth: AuthContext, raw: unknown) {
    const b = parse(settingsSave, raw);
    // Shared layers need edit on admin.settings; the user layer is the caller's own (server-derived id).
    if (b.scope !== 'user') await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    const value = resolvePerfSettings(b.value as Partial<PerfSettings>);
    return this.one(Prisma.sql`SELECT perf_settings_save(${b.scope}::text, ${b.scopeId}::text,
      ${JSON.stringify(value)}::jsonb, ${b.reason}::text) AS r`);
  }

  async rollbackSettings(auth: AuthContext, raw: unknown) {
    const b = parse(settingsRollback, raw);
    if (b.scope !== 'user') await this.access.requireAdmin('admin.settings', 'edit');
    void auth;
    return this.one(Prisma.sql`SELECT perf_settings_rollback(${b.scope}::text, ${b.scopeId}::text,
      ${b.toVersion}::int, ${b.reason}::text) AS r`);
  }

  async exportSettings(auth: AuthContext, project?: string) {
    await this.access.requireAdmin('admin.settings', 'view');
    void auth;
    const resolved = await this.resolved(project ?? null);
    return {
      settingsKey: PERF_SETTINGS_KEY, exportedAt: new Date().toISOString(),
      settings: effectivePerfSettings(resolved.layers ?? []), layers: resolved.layers ?? [],
    };
  }

  /** Compute-only plan for one item: the decision the client will make, with the caller's effective settings. */
  async plan(_auth: AuthContext, raw: unknown) {
    const b = parse(planBody, raw);
    const resolved = await this.resolved(null);
    const settings = effectivePerfSettings(resolved.layers ?? []);
    const body = b.body as Record<string, unknown>;
    for (const k of ['scope', 'permissions', 'userId', 'user_id', 'roles', 'grants']) {
      if (k in body) throw new ProblemException(422, 'validation_failed', { detail: `${k} is server-derived and must not be sent.` });
    }
    switch (b.op) {
      case 'dedupe-key': {
        const req = z.object({
          method: z.string().min(1).max(16), path: z.string().min(1).max(500),
          hasBody: z.boolean().optional(), dedupeOptOut: z.boolean().optional(),
          headers: z.record(z.string(), z.string()).optional(),
        }).strict().parse(body);
        const key = perfDedupeKey(settings, req);
        return { op: b.op, item: 'PERF-20261213-08', shared: key !== null, key, forgottenOnSettle: true, cache: false };
      }
      case 'debounce-plan': {
        const req = z.object({
          kind: z.enum(['search', 'filter']), values: z.array(z.string().max(200)).max(50),
          intervalMs: z.number().int().min(0).max(60_000),
        }).strict().parse(body);
        return { op: b.op, item: 'PERF-20261213-08', ...perfDebouncePlan(settings, req.kind, req.values, req.intervalMs) };
      }
      case 'skeleton-plan': {
        const req = z.object({ variant: z.enum(['list', 'table', 'cards', 'screen']) }).strict().parse(body);
        return { op: b.op, item: 'PERF-20261213-09', ...perfSkeletonPlan(settings, req.variant) };
      }
      case 'image-plan': {
        const req = z.object({
          src: z.string().min(1).max(1000), width: z.number().int().positive().max(10000).optional(),
          height: z.number().int().positive().max(10000).optional(), critical: z.boolean().optional(),
          avifSrcSet: z.string().max(2000).optional(), webpSrcSet: z.string().max(2000).optional(),
          fallbackSrc: z.string().max(1000).optional(),
        }).strict().parse(body);
        return { op: b.op, item: 'PERF-20261213-10', ...perfImagePlan(settings, req) };
      }
    }
  }
}
