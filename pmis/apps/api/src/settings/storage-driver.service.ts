import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { parseIfMatch } from '../common/etag';
import { ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { effectiveStorage } from '../documents/storage-runtime';
import { StorageService } from '../documents/storage.service';
import {
  storageDriverMarkAppliedSchema, storageDriverRequestPostSchema, storageDriverRequestsQuerySchema, storageDriverWithdrawSchema,
} from './storage-driver.schema';

interface StorageDriverStatus {
  driver: 'local' | 's3';
  variant: 'local' | 'minio' | 'aws-s3' | 's3-compatible';
  endpoint: string | null;
  bucket: string | null;
  region: string | null;
  local_dir: string;
  access_key_set: boolean;
  secret_key_set: boolean;
  configured_from: 'settings' | 'local';
  switchable_at_runtime: boolean;
  valid: boolean;
  problems: { path: string; message: string }[];
}

interface StorageDriverRequestRow {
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

export interface StorageDriverTarget {
  driver: 'local' | 's3';
  endpoint?: string | null;
  bucket?: string | null;
  region?: string | null;
  localDir?: string | null;
}

/**
 * The one target validation for a requested storage switch (migration 9637), mirrored by the SQL door
 * `storage_driver_target_problems`: an S3 target needs its endpoint and bucket, both or neither, never
 * half; a local target takes no S3 fields. Returns the field problems in a stable order.
 */
export function storageDriverProblems(t: StorageDriverTarget): { path: string; message: string }[] {
  const problems: { path: string; message: string }[] = [];
  const endpoint = t.endpoint?.trim() ? t.endpoint.trim() : null;
  const bucket = t.bucket?.trim() ? t.bucket.trim() : null;
  const region = t.region?.trim() ? t.region.trim() : null;
  const localDir = t.localDir?.trim() ? t.localDir.trim() : null;
  if (t.driver === 's3') {
    if (!endpoint) problems.push({ path: '/endpoint', message: 'An S3 target needs an endpoint and a bucket (both or neither).' });
    else if (!/^https?:\/\/[^/\s]+$/.test(endpoint)) problems.push({ path: '/endpoint', message: 'The endpoint must be an http or https URL with no path.' });
    if (endpoint && !bucket) problems.push({ path: '/bucket', message: 'An S3 target needs an endpoint and a bucket (both or neither).' });
    else if (bucket && (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) || bucket.includes('..'))) {
      problems.push({ path: '/bucket', message: 'A bucket is 3 to 63 lower-case letters, digits, dots and hyphens.' });
    }
    if (region && !/^[a-z]{2}-[a-z]+-[0-9]+$/.test(region)) problems.push({ path: '/region', message: 'region must look like us-east-1.' });
    if (localDir) problems.push({ path: '/local_dir', message: 'local_dir does not apply to S3 storage.' });
  } else {
    if (endpoint) problems.push({ path: '/endpoint', message: 'An endpoint does not apply to local storage.' });
    if (bucket) problems.push({ path: '/bucket', message: 'A bucket does not apply to local storage.' });
    if (region) problems.push({ path: '/region', message: 'A region does not apply to local storage.' });
  }
  return problems;
}

/** The flavour of an S3 endpoint, for display only. */
export function resolveStorageVariant(endpoint: string | null): 'local' | 'minio' | 'aws-s3' | 's3-compatible' {
  if (!endpoint) return 'local';
  let host: string;
  try { host = new URL(endpoint).hostname.toLowerCase(); } catch { return 's3-compatible'; }
  if (host.includes('minio')) return 'minio';
  if (host.endsWith('.amazonaws.com') || host.includes('.s3.') || host.startsWith('s3.')) return 'aws-s3';
  return 's3-compatible';
}

/**
 * Settings-completeness audit P15 gap #13 (migration 9637), integrated into #3898, the one storage
 * carrier. Settings > Data > Storage (12322) is the only S3 source: the secret is sealed there, the
 * connection is tested there and activation needs no server-environment edit, so this service adds no
 * second driver source and never accepts or returns a key. It (a) shows the effective driver the
 * runtime cache decided (Settings S3 while enabled and complete, otherwise local disk) and (b) records
 * validated change requests for the governed switch: an admin files the target, the switch is made in
 * Settings > Data > Storage (which migrates the stored objects into the new store before it saves,
 * StorageService.migrateObjects), and a System Admin other than the requester marks the request
 * applied, completing any remaining object migration into the effective store first. At most one
 * request waits at a time; every step is audited in the SQL doors.
 */
@Injectable()
export class StorageDriverService {
  constructor(
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly storage: StorageService,
  ) {}

  private async requireSystemAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'System Admin only.' });
  }

  /** GET /settings/storage-driver: the effective driver, from the Settings runtime cache (12322). */
  async get(): Promise<StorageDriverStatus> {
    await this.access.requireAdmin('admin.settings', 'view');
    const eff = effectiveStorage();
    const problems = eff.driver === 's3'
      ? storageDriverProblems({ driver: 's3', endpoint: eff.s3?.endpoint, bucket: eff.s3?.bucket, region: eff.s3?.region })
      : storageDriverProblems({ driver: 'local', localDir: this.cfg.storage.localDir });
    return {
      driver: eff.driver,
      variant: eff.driver === 's3' ? resolveStorageVariant(eff.s3?.endpoint ?? null) : 'local',
      endpoint: eff.s3?.endpoint ?? null,
      bucket: eff.s3?.bucket ?? null,
      region: eff.s3?.region ?? null,
      local_dir: this.cfg.storage.localDir,
      access_key_set: (eff.s3?.accessKey ?? '') !== '',
      secret_key_set: (eff.s3?.secretKey ?? '') !== '',
      configured_from: eff.source,
      switchable_at_runtime: true,
      valid: problems.length === 0,
      problems,
    };
  }

  /** GET /settings/storage-driver/requests?status= */
  async requests(status: string | undefined): Promise<StorageDriverRequestRow[]> {
    await this.access.requireAdmin('admin.settings', 'view');
    const q = parse(storageDriverRequestsQuerySchema, status === undefined ? null : status);
    return this.door.queryRows<StorageDriverRequestRow[]>(Prisma.sql`
      SELECT * FROM public.storage_driver_requests_json(${q === 'all' ? null : q})`);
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
    const rows = await this.door.queryRows<{ id: string }[]>(Prisma.sql`
      SELECT public.me_storage_driver_request(${b.driver}, ${b.endpoint ?? null}, ${b.bucket ?? null}, ${b.region ?? null},
        ${b.local_dir ?? null}, ${b.reason}) AS id`);
    return rows[0]!;
  }

  /** POST /settings/storage-driver/requests/:id/withdraw (the requester or a System Admin, step-up, audited). */
  async withdraw(auth: AuthContext, id: string, body: unknown): Promise<{ ok: true }> {
    await this.stepUp.require(auth);
    const b = parse(storageDriverWithdrawSchema, body ?? {});
    await this.door.execute(Prisma.sql`
      SELECT public.me_storage_driver_request_withdraw(${parse(uuidSchema, id)}::uuid, ${b.reason ?? null})`);
    return { ok: true };
  }

  /** POST /settings/storage-driver/requests/:id/mark-applied (System Admin other than the requester, If-Match, audited).
   * The remaining stored objects are migrated into the effective store first, so a request is
   * never marked applied while its objects still live only in the previous store. */
  async markApplied(auth: AuthContext, id: string, ifMatch: string | undefined, body: unknown) {
    await this.requireSystemAdmin();
    await this.stepUp.require(auth);
    const b = parse(storageDriverMarkAppliedSchema, body);
    await this.storage.migrateObjectsToEffective();
    const rows = await this.door.queryRows<{ j: { id: string; status: string; row_version: number } }[]>(Prisma.sql`
      SELECT public.admin_storage_driver_request_mark_applied(${parse(uuidSchema, id)}::uuid, ${parseIfMatch(ifMatch)}::int, ${b.reason}) AS j`);
    return rows[0]!.j;
  }
}
