import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { APP_CONFIG, resolveStorageVariant, storageDriverProblems, type AppConfig } from '../config/config';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import {
  storageDriverMarkAppliedSchema, storageDriverRequestPostSchema, storageDriverRequestsQuerySchema, storageDriverWithdrawSchema,
} from './storage-driver.schema';
import { liveMatchesStorageRequest } from './storage-driver-live';

export interface StorageDriverStatus {
  driver: 'local' | 's3';
  variant: 'local' | 'minio' | 'aws-s3' | 's3-compatible';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  local_dir: string;
  access_key_set: boolean;
  secret_key_set: boolean;
  configured_from: 'environment';
  switchable_at_runtime: boolean;
  valid: boolean;
  problems: { path: string; message: string }[];
}

export interface StorageDriverRequestRow {
  id: string;
  requested_driver: 'local' | 's3';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  local_dir: string | null;
  reason: string;
  status: 'pending' | 'applied' | 'withdrawn';
  created_at: string;
  requested_by: string;
  requester_name: string;
  decided_by: string | null;
  decider_name: string | null;
  decided_at: string | null;
  decision_reason: string | null;
  applied_by: string | null;
  applier_name: string | null;
  applied_at: string | null;
  row_version: number;
}

/**
 * Settings-completeness audit P15 gap #13 (migration 9637): the file storage driver (ADR 0008 amendment 3).
 *
 * The driver is install-time-only. The storage client is built once from the environment at start-up, the objects
 * already stored stay in the old store, and the keys live only in the environment — so no endpoint here flips the
 * driver at runtime. This service (a) shows the live driver, bucket and key status (set or not set, never the values)
 * and (b) records validated change requests for the installer: the installer sets the environment, mirrors the store
 * (`mc mirror`), restarts, and a System Admin then marks the request applied. The rules (all-or-none S3, no S3 fields
 * on a local target) live in the SQL doors too; this service checks the caller's right and forwards.
 */
@Injectable()
export class StorageDriverService {
  constructor(
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
  ) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'System Admin only.' });
  }

  /** GET /settings/storage-driver: the live driver, read from the start-up environment. */
  async get(): Promise<StorageDriverStatus> {
    await this.access.requireAdmin('admin.settings', 'view');
    const s = this.cfg.storage;
    const problems = s.driver === 's3'
      ? storageDriverProblems({ driver: 's3', endpoint: s.s3?.endpoint, bucket: s.s3?.bucket, region: s.s3?.region })
      : storageDriverProblems({ driver: 'local', localDir: s.localDir });
    return {
      driver: s.driver,
      variant: s.driver === 's3' ? resolveStorageVariant(s.s3?.endpoint ?? null) : 'local',
      endpoint: s.s3?.endpoint ?? null,
      bucket: s.s3?.bucket ?? null,
      region: s.s3?.region ?? null,
      local_dir: s.localDir,
      access_key_set: (s.s3?.accessKey ?? '') !== '',
      secret_key_set: (s.s3?.secretKey ?? '') !== '',
      configured_from: 'environment',
      switchable_at_runtime: false,
      valid: problems.length === 0,
      problems,
    };
  }

  /** GET /settings/storage-driver/requests?status= */
  async requests(status: string | undefined): Promise<StorageDriverRequestRow[]> {
    await this.access.requireAdmin('admin.settings', 'view');
    const q = parse(storageDriverRequestsQuerySchema, status === undefined ? null : status);
    const rows = await this.db.tx.$queryRaw<StorageDriverRequestRow[]>(Prisma.sql`
      SELECT * FROM public.storage_driver_requests_json(${q === 'all' ? null : q})`);
    return rows;
  }

  /** POST /settings/storage-driver/requests (admin.settings view, step-up, reason, audited). */
  async request(auth: AuthContext, body: unknown): Promise<{ id: string }> {
    await this.access.requireAdmin('admin.settings', 'view');
    await this.stepUp.require(auth);
    const b = parse(storageDriverRequestPostSchema, body);
    const problems = storageDriverProblems({ driver: b.driver, endpoint: b.endpoint, bucket: b.bucket, region: b.region, localDir: b.local_dir });
    if (problems.length) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'The requested storage target is not valid.',
        errors: problems.map((p) => ({ path: p.path, code: 'invalid', message: p.message })),
      });
    }
    const rows = await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT public.me_storage_driver_request(${b.driver}, ${b.endpoint ?? null}, ${b.bucket ?? null}, ${b.region ?? null},
        ${b.local_dir ?? null}, ${b.reason}) AS id`);
    return rows[0]!;
  }

  /** POST /settings/storage-driver/requests/:id/withdraw (the requester or a System Admin, step-up, audited). */
  async withdraw(auth: AuthContext, id: string, body: unknown): Promise<{ ok: true }> {
    await this.stepUp.require(auth);
    const b = parse(storageDriverWithdrawSchema, body ?? {});
    await this.db.tx.$executeRaw(Prisma.sql`
      SELECT public.me_storage_driver_request_withdraw(${parse(uuidSchema, id)}::uuid, ${b.reason ?? null})`);
    return { ok: true };
  }

  /** POST /settings/storage-driver/requests/:id/mark-applied (System Admin other than the requester, If-Match, audited).
   * Point 27: the live start-up configuration must already be the requested
   * target, proven here before the door is called; a request whose installer
   * step has not really happened (old driver, other bucket/directory) is
   * refused 409 and stays pending. */
  async markApplied(auth: AuthContext, id: string, ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(storageDriverMarkAppliedSchema, body);
    const requestId = parse(uuidSchema, id);
    // Only the pending request is read here (at most one exists): the full
    // list is capped at 200 rows, so an older pending request could fall off
    // it behind newer decided ones and be refused as not found. A request
    // that is not pending falls through to the door, which repeats the
    // existence, version, status and requester checks with their established
    // status codes; the live-target proof runs only for the pending one.
    const rows0 = await this.db.tx.$queryRaw<StorageDriverRequestRow[]>(Prisma.sql`
      SELECT * FROM public.storage_driver_requests_json('pending')`);
    const req = rows0.find((r) => r.id === requestId);
    if (req) {
      if (req.requested_by === auth.user.id) throw new ProblemException(409, 'invalid_transition', { detail: 'The requester cannot mark their own request applied.' });
      const version = parseIfMatch(ifMatch);
      if (version === null) throw new ProblemException(428, 'precondition_required', { detail: 'Send the ETag of the request you read in If-Match.' });
      if (version !== req.row_version) throw new ProblemException(412, 'precondition_failed', { detail: 'The request changed since it was read.' });
      const s = this.cfg.storage;
      const live = {
        driver: s.driver, endpoint: s.s3?.endpoint ?? null, bucket: s.s3?.bucket ?? null,
        region: s.s3?.region ?? null, localDir: s.localDir,
      };
      if (!liveMatchesStorageRequest(live, req)) {
        throw new ProblemException(409, 'invalid_transition', {
          detail: `The live storage is still ${live.driver}${live.bucket ? ` bucket ${live.bucket}` : ''}, not the requested ${req.requested_driver} target. Apply the installer step and restart first; the request stays pending.`,
        });
      }
    }
    const rows = await this.db.tx.$queryRaw<{ j: { id: string; status: string; row_version: number } }[]>(Prisma.sql`
      SELECT public.admin_storage_driver_request_mark_applied(${requestId}::uuid, ${parseIfMatch(ifMatch)}::int, ${b.reason}) AS j`);
    return rows[0]!.j;
  }
}
