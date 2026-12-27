import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Body, Controller, Get, Headers, HttpCode, Inject, Injectable, Logger, Post, Put, Res, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { etagHeader, parseIfMatch } from '../common/etag';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { applyStorageSettings, effectiveStorage, type S3RuntimeConfig } from '../documents/storage-runtime';
import { StorageService } from '../documents/storage.service';

/** S3 connection fields shared by storage settings and backup activation: one definition, both save schemas. */
export const s3ConnectionFields = {
  endpoint: z.string().trim().max(500).default(''),
  bucket: z.string().trim().max(63).default(''),
  region: z.string().trim().max(50).default('us-east-1'),
  access_key: z.string().trim().max(200).default(''),
  secret_key: z.string().max(500).optional(),
  clear_secret: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
};
const saveSchema = z.object({
  enabled: z.boolean(),
  ...s3ConnectionFields,
}).strict();
const testSchema = saveSchema.omit({ enabled: true, reason: true });

interface StorageJson {
  enabled: boolean;
  endpoint: string;
  bucket: string;
  region: string;
  access_key: string;
  has_secret: boolean;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
}
interface RuntimeJson extends Omit<StorageJson, 'has_secret' | 'version' | 'updated_at' | 'updated_by'> {
  secret_enc: string;
}

const AAD = 'storage:s3';

/** One real round trip: head the bucket, write a probe object, read it back, delete it. */
export async function testS3Connection(cfg: S3RuntimeConfig): Promise<{ ok: boolean; detail: string }> {
  const client = new S3Client({
    endpoint: cfg.endpoint, region: cfg.region, forcePathStyle: true,
    credentials: { accessKeyId: cfg.accessKey, secretAccessKey: cfg.secretKey },
    maxAttempts: 1, requestHandler: { requestTimeout: 10_000, connectionTimeout: 10_000 },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const key = `probe/storage-settings-${Date.now()}.txt`;
  try {
    await client.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
    await client.send(new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: 'storage-settings-probe', ContentType: 'text/plain' }));
    const got = await client.send(new GetObjectCommand({ Bucket: cfg.bucket, Key: key }));
    const text = await got.Body?.transformToString();
    await client.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key })).catch(() => undefined);
    return text === 'storage-settings-probe'
      ? { ok: true, detail: 'Connected: the bucket answered a write, read and delete round trip.' }
      : { ok: false, detail: 'The probe object did not read back as written.' };
  } catch (e) {
    return { ok: false, detail: `Connection failed: ${(e as Error).message}` };
  } finally {
    client.destroy();
  }
}

/**
 * Settings > Data > Storage (TEST2-33, migration 12322): S3-compatible file
 * storage entered and activated by a System Admin, no server environment
 * edit and no restart. The secret key is sealed (AES-256-GCM) and never
 * returned. Enabling requires a passing connection test with the exact
 * values being saved. Settings is the only S3 source: while the setting
 * is off, local disk decides and the server environment never activates
 * S3; a switch first migrates the stored objects into the new store
 * (StorageService.migrateObjects) and is refused, with nothing saved, when
 * an object cannot be carried. Read: admin.settings view. Save:
 * admin.settings edit, reason, If-Match, audited in the database door.
 */
@Injectable()
export class StorageSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('StorageSettings');
  private timer: NodeJS.Timeout | undefined;
  constructor(
    private readonly door: DbDoorService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
  ) {}

  onModuleInit(): void {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), 30_000);
    this.timer.unref();
  }
  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Load the runtime half (secret unsealed inside this process only) into the storage cache. */
  async refresh(): Promise<void> {
    try {
      const rows = await this.door.clientRows<{ j: RuntimeJson }[]>`SELECT storage_s3_runtime_json() AS j`;
      const j = rows[0]?.j;
      if (!j?.enabled || !j.secret_enc) { applyStorageSettings(null); return; }
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) { applyStorageSettings(null); return; }
      applyStorageSettings({
        endpoint: j.endpoint, bucket: j.bucket, region: j.region, accessKey: j.access_key,
        secretKey: decryptSecret(key, AAD, j.secret_enc).toString('utf8'),
      });
    } catch (e) {
      this.log.warn(`could not read the storage settings, keeping the last values: ${(e as Error).message}`);
    }
  }

  private async who(id: string | null) {
    if (!id) return null;
    const u = await this.door.queryRows<{ display_name: string; employee_id: string | null }[]>(
      Prisma.sql`SELECT display_name, employee_id FROM users WHERE id = ${id}::uuid`);
    return { id, display_name: u[0]?.display_name ?? '', employee_id: u[0]?.employee_id?.trim() ?? null };
  }

  private async dto(j: StorageJson) {
    const eff = effectiveStorage();
    return {
      ...j,
      updated_by: await this.who(j.updated_by),
      effective: { driver: eff.driver, source: eff.source, bucket: eff.s3?.bucket ?? null, endpoint: eff.s3?.endpoint ?? null },
    };
  }

  /** GET /settings/storage */
  async get() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.door.queryRows<{ j: StorageJson }[]>`SELECT storage_s3_json() AS j`;
    return this.dto(r[0]!.j);
  }

  /** The candidate configuration, with the stored secret when none was typed. */
  private async candidate(b: z.infer<typeof testSchema>): Promise<S3RuntimeConfig> {
    let secret = b.secret_key ?? '';
    if (!secret && !b.clear_secret) {
      const rows = await this.door.queryRows<{ j: RuntimeJson }[]>`SELECT storage_s3_runtime_json() AS j`;
      const enc = rows[0]?.j.secret_enc ?? '';
      const key = parseEncKey(this.config.totpEncKey);
      if (enc && key) secret = decryptSecret(key, AAD, enc).toString('utf8');
    }
    return { endpoint: b.endpoint, bucket: b.bucket, region: b.region || 'us-east-1', accessKey: b.access_key, secretKey: secret };
  }

  /** POST /settings/storage/test */
  async test(raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = parse(testSchema, raw);
    const cfg = await this.candidate(b);
    if (!cfg.endpoint || !cfg.bucket || !cfg.accessKey || !cfg.secretKey) {
      throw problems.validation([{ path: '/', code: 'required', message: 'Endpoint, bucket, access key and secret key are all needed to test.' }]);
    }
    return testS3Connection(cfg);
  }

  /** PUT /settings/storage */
  async put(ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin('admin.settings', 'edit');
    const version = parseIfMatch(ifMatch);
    const b = parse(saveSchema, raw);
    const previous = effectiveStorage().s3;
    let next: S3RuntimeConfig | null = null;
    if (b.enabled) {
      const cfg = await this.candidate(b);
      const result = await testS3Connection(cfg);
      if (!result.ok) {
        throw problems.validation([{ path: '/endpoint', code: 'connection_failed', message: result.detail }],
          'S3 storage was not enabled: the connection test failed, so nothing was saved.');
      }
      next = cfg;
    }
    // The objects move before the switch is saved: a switch that cannot carry every
    // stored object is refused here, with the previous store still effective.
    try {
      await this.storage.migrateObjects(previous, next);
    } catch (e) {
      throw problems.validation([{ path: '/endpoint', code: 'migration_failed', message: (e as Error).message }],
        'Storage was not switched: the stored objects could not be migrated, so nothing was saved.');
    }
    let enc: string | null = null;
    if (b.secret_key) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw problems.badRequest('The encryption key is not configured.');
      enc = encryptSecret(key, AAD, Buffer.from(b.secret_key, 'utf8'));
    }
    const r = await this.door.queryRows<{ j: StorageJson }[]>(Prisma.sql`
      SELECT admin_save_storage_s3(${b.enabled}::boolean, ${b.endpoint}::text, ${b.bucket}::text,
        ${b.region}::text, ${b.access_key}::text, ${enc}::text, ${b.clear_secret ?? false}::boolean,
        ${b.reason}::text, ${version}::int) AS j`);
    await this.refresh();
    return this.dto(r[0]!.j);
  }
}

@Controller('settings/storage')
export class StorageSettingsController {
  constructor(private readonly svc: StorageSettingsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('test')
  @HttpCode(200)
  test(@Body() body: unknown) {
    return this.svc.test(body);
  }
}

