import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { limit } from '../ops/ops-limits';
import { applyFileLimits, FILE_LIMIT_DEFAULTS, FILE_LIMIT_RANGES, type FileLimitKey } from './file-limits';
import { fileLimitsPutSchema } from './file-limits.schema';

interface LimitsJson {
  company_file_max_mb: number;
  media_export_max_items: number;
  presence_minutes: number;
  finance_scan_max_rows: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

const REFRESH_MS = 30_000;

/** The values the server reads from the environment, shown read-only (a change needs the installer and a restart). Only numbers, never a secret. */
function environment(): { key: string; value: number; source: 'env' | 'default' }[] {
  const num = (name: string, fallback: number): { value: number; source: 'env' | 'default' } => {
    const v = Number(process.env[name]);
    return Number.isFinite(v) && v > 0 ? { value: Math.floor(v), source: 'env' } : { value: fallback, source: 'default' };
  };
  return [
    { key: 'PMIS_IMPORT_MAX_BYTES', ...num('PMIS_IMPORT_MAX_BYTES', 5 * 1024 * 1024) },
    { key: 'PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES', ...num('PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES', 50 * 1024 * 1024) },
    { key: 'PMIS_IMPORT_MAX_ROWS', value: limit('import.max_rows'), source: process.env.PMIS_IMPORT_MAX_ROWS ? 'env' : 'default' },
  ];
}

/**
 * Settings review item 5 (contract 0.15.2771): the files and exports limits, setting `files.limits`. The settings doors need admin.settings. The code reads the numbers through
 * `fileLimit()` in ./file-limits. The import limits that come from the environment are listed beside them, read-only.
 */
@Injectable()
export class FileLimitsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('FileLimits');
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the effective limits outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: LimitsJson }[]>`SELECT file_limits_json() AS j`;
      if (rows[0]) applyFileLimits(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.log.warn(`could not read the file limits, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async dto(c: LimitsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const ranges = Object.fromEntries((Object.keys(FILE_LIMIT_DEFAULTS) as FileLimitKey[]).map((k) => [k, { default: FILE_LIMIT_DEFAULTS[k], min: FILE_LIMIT_RANGES[k][0], max: FILE_LIMIT_RANGES[k][1] }]));
    return { ...c, updated_by, ranges, environment: environment() };
  }

  /** GET /settings/file-limits */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>`SELECT file_limits_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/file-limits */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...limits } = parse(fileLimitsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>(Prisma.sql`
      SELECT admin_save_file_limits(${JSON.stringify(limits)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { parseIfMatch } from '../common/etag';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { readEnvWithFallback } from '../config/env-fallback';
import { limit } from '../ops/ops-limits';
import { applyFileLimits, FILE_LIMIT_DEFAULTS, FILE_LIMIT_RANGES, type FileLimitKey } from './file-limits';
import { fileLimitsPutSchema } from './file-limits.schema';

interface LimitsJson {
  company_file_max_mb: number;
  media_export_max_items: number;
  presence_minutes: number;
  finance_scan_max_rows: number;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}

const REFRESH_MS = 30_000;

/** The values the server reads from the environment, shown read-only (a change needs the installer and a restart). Only numbers, never a secret. */
function environment(): { key: string; value: number; source: 'env' | 'default' }[] {
  const num = (newName: string, oldName: string, fallback: number): { value: number; source: 'env' | 'default' } => {
    const raw = readEnvWithFallback(newName, oldName);
    const v = raw === undefined ? NaN : Number(raw);
    return Number.isFinite(v) && v > 0 ? { value: Math.floor(v), source: 'env' } : { value: fallback, source: 'default' };
  };
  return [
    { key: 'SHAM_IMPORT_MAX_BYTES', ...num('SHAM_IMPORT_MAX_BYTES', 'PMIS_IMPORT_MAX_BYTES', 5 * 1024 * 1024) },
    { key: 'SHAM_IMPORT_MAX_UNCOMPRESSED_BYTES', ...num('SHAM_IMPORT_MAX_UNCOMPRESSED_BYTES', 'PMIS_IMPORT_MAX_UNCOMPRESSED_BYTES', 50 * 1024 * 1024) },
    { key: 'SHAM_IMPORT_MAX_ROWS', value: limit('import.max_rows'), source: readEnvWithFallback('SHAM_IMPORT_MAX_ROWS', 'PMIS_IMPORT_MAX_ROWS') ? 'env' : 'default' },
  ];
}

/**
 * Settings review item 5 (contract 0.15.2771): the files and exports limits, setting `files.limits`. The settings doors need admin.settings. The code reads the numbers through
 * `fileLimit()` in ./file-limits. The import limits that come from the environment are listed beside them, read-only.
 */
@Injectable()
export class FileLimitsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('FileLimits');
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reads the effective limits outside any request. A failure keeps the previous values. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.db.client.$queryRaw<{ j: LimitsJson }[]>`SELECT file_limits_json() AS j`;
      if (rows[0]) applyFileLimits(rows[0].j as unknown as Record<string, unknown>);
    } catch (e) {
      this.log.warn(`could not read the file limits, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async dto(c: LimitsJson) {
    let updated_by: { id: string; display_name: string; employee_id: string | null } | null = null;
    if (c.updated_by) {
      const u = await this.db.tx.$queryRaw<{ display_name: string; employee_id: string | null }[]>`SELECT display_name, employee_id FROM users WHERE id = ${c.updated_by}::uuid`;
      updated_by = { id: c.updated_by, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
    }
    const ranges = Object.fromEntries((Object.keys(FILE_LIMIT_DEFAULTS) as FileLimitKey[]).map((k) => [k, { default: FILE_LIMIT_DEFAULTS[k], min: FILE_LIMIT_RANGES[k][0], max: FILE_LIMIT_RANGES[k][1] }]));
    return { ...c, updated_by, ranges, environment: environment() };
  }

  /** GET /settings/file-limits */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>`SELECT file_limits_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** PUT /settings/file-limits */
  async put(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const { reason, ...limits } = parse(fileLimitsPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: LimitsJson }[]>(Prisma.sql`
      SELECT admin_save_file_limits(${JSON.stringify(limits)}::jsonb, ${reason}::text, ${version}::int) AS j`);
    void this.refresh();
    return this.dto(r[0]!.j);
  }
}
