import { Prisma } from '../generated/prisma/client';
import type { DbService } from '../db/db.service';
import { IMPORT_PROFILES, type ImportRowAction, type StagedRow, type StagingImportProfile } from '../imports/import-runner';
import { exportCsvCell } from '../exports/kinds';

/**
 * Engine unification G (10900): the client-setup migration import as a staging profile of the one import runner.
 * The profile owns nothing new: preview/apply/report/undo call the same client_setup_* database doors over the
 * client_import_runs / client_import_rows staging tables, with the same admin right, settings (enabled, allowed
 * entities, limits, duplicate policy, reason, undo), audit rows and notifications as before. The runner supplies
 * the shared pipeline shape and counts; this file is the registration, not a parallel importer.
 */
export interface ClientSetupRunJson {
  id: string;
  version: number;
  counts?: Record<string, number>;
  rows?: { row_no: number; action: string; status: string; errors: { path: string; code: string; message: string }[]; mapped: Record<string, unknown> }[];
  [key: string]: unknown;
}

export interface ClientSetupPreviewInput {
  entity: string;
  source_name: string;
  file_name: string;
  format: string;
  mapping: Record<string, string>;
  reason: string | null;
  max_rows: number;
}

export function clientSetupImportProfile(
  db: DbService,
  input: ClientSetupPreviewInput,
  applyCtx: { version?: number; reason?: string | null } = {},
): StagingImportProfile<{ row_no: number; values: Record<string, string> }, ClientSetupRunJson> {
  return {
    descriptor: IMPORT_PROFILES.find((p) => p.key === 'client_setup_migration')!,
    preview: async (rows) => {
      const r = await db.tx.$queryRaw<{ j: ClientSetupRunJson }[]>(Prisma.sql`
        SELECT client_setup_preview_run(${input.entity}::text, ${input.source_name}::text, ${input.file_name}::text, ${input.format}::text,
          ${JSON.stringify(input.mapping)}::jsonb, ${JSON.stringify(rows)}::jsonb, ${input.reason}::text) AS j`);
      const run = r[0]!.j;
      // Read the staged rows back in full so the runner counts every row, not only the first page of the DTO.
      const full = await db.tx.$queryRaw<{ j: ClientSetupRunJson }[]>(Prisma.sql`
        SELECT client_setup_run_json(${run.id}::uuid, ${Math.max(input.max_rows, rows.length)}::int, 0, NULL) AS j`);
      const staged: StagedRow<{ row_no: number; values: Record<string, string> }>[] = (full[0]!.j.rows ?? []).map((row) => ({
        row_no: row.row_no,
        action: (['create', 'update', 'skip', 'unchanged', 'error'].includes(row.action) ? row.action : 'error') as ImportRowAction,
        row: rows.find((x) => x.row_no === row.row_no) ?? { row_no: row.row_no, values: {} },
        errors: Array.isArray(row.errors) ? row.errors : [],
      }));
      return { run, staged };
    },
    apply: async (run) => {
      const r = await db.tx.$queryRaw<{ j: ClientSetupRunJson }[]>(Prisma.sql`
        SELECT client_setup_apply_run(${run.id}::uuid, ${(applyCtx.version ?? run.version)}::int, ${applyCtx.reason ?? null}::text) AS j`);
      Object.assign(run, r[0]!.j);
      const counts = (r[0]!.j.counts ?? {}) as Record<string, number>;
      return { applied: Number(counts['applied'] ?? 0), failed: Number(counts['error'] ?? 0) };
    },
    report: async (run) => {
      const r = await db.tx.$queryRaw<{ j: { row_no: number; source_key: string | null; action: string; status: string; errors: unknown; target_id: string | null }[] }[]>(
        Prisma.sql`SELECT client_setup_report_rows(${run.id}::uuid) AS j`);
      const lines = ['row_no,source_key,action,status,errors,target_id'];
      for (const row of r[0]!.j) {
        lines.push([row.row_no, row.source_key, row.action, row.status, JSON.stringify(row.errors ?? []), row.target_id].map(exportCsvCell).join(','));
      }
      return { name: `client-import-${run.id}.csv`, body: `${lines.join('\r\n')}\r\n` };
    },
    undo: async (run) => {
      const r = await db.tx.$queryRaw<{ j: ClientSetupRunJson }[]>(Prisma.sql`
        SELECT client_setup_undo_run(${run.id}::uuid, ${applyCtx.reason ?? null}::text) AS j`);
      Object.assign(run, r[0]!.j);
    },
  };
}

import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ImportProfileRegistry } from '../imports/import-runner';

/** Registers the client-setup migration import in the one import registry at module init, so
 * `GET /engines/import/profiles` reads it `migrated` (not `carrier`) wherever this carrier is present. */
@Injectable()
export class ClientSetupImportProfileRegistration implements OnModuleInit {
  constructor(private readonly registry: ImportProfileRegistry) {}

  onModuleInit(): void {
    this.registry.register(IMPORT_PROFILES.find((p) => p.key === 'client_setup_migration')!);
  }
}
