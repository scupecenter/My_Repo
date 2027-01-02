import { describe, expect, it } from 'vitest';
import { backupConfigFingerprint, backupKeysToPrune, backupReverseMapping, copyFileAtomic, driveJwt, driveProbeBody, ensureSftpKeyPair, localDateKey, parseScratchCapability, parseSftpRepo, pgParts, pinnedDriveFetch, pitrModesFor, safeRestorePath, scratchCapabilityDetail, sshHostFingerprint, streamToFile, unsafeLocalRepoPath, validRepoSpec } from '../src/settings/backup-activation.service';
import { s3Fingerprint } from '../src/documents/storage-runtime';

/** Activation: pg_dump/pg_restore connection parts keep the password out of argv. */
describe('backup activation pg parts', () => {
  it('parses host, port, user and database, password only in the environment', () => {
    const pg = pgParts('postgresql://app:s3cret@db.internal:5433/pmis?sslmode=require');
    expect(pg.database).toBe('pmis');
    expect(pg.args).toEqual(['-h', 'db.internal', '-p', '5433', '-U', 'app']);
    expect(pg.args.join(' ')).not.toContain('s3cret');
    expect(pg.env.PGPASSWORD).toBe('s3cret');
    expect(pg.env.PGSSLMODE).toBe('require');
  });
});

describe('backup activation retention and schedule', () => {
  it('prunes only own backup objects, oldest first, keeping the newest copies', () => {
    const keys = [
      'backups/backup-2026-12-03.dump',
      'backups/backup-2026-12-01.dump',
      'backups/backup-2026-12-02.dump',
      'backups/keep-me.txt',
      'backups/other/backup-2026-12-01.dump',
      'docs/backup-2026-12-01.dump',
    ];
    expect(backupKeysToPrune(keys, 2)).toEqual(['backups/backup-2026-12-01.dump']);
    expect(backupKeysToPrune(keys, 3)).toEqual([]);
    expect(backupKeysToPrune(keys, 1)).toEqual([
      'backups/backup-2026-12-01.dump',
      'backups/backup-2026-12-02.dump',
    ]);
  });

  it('keys the once-a-day guard by the local calendar day', () => {
    expect(localDateKey(new Date(2026, 11, 19, 2, 0))).toBe('2026-12-19');
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

describe('storage S3 identity', () => {
  const cfg = { endpoint: 'http://minio:9000', bucket: 'files', region: 'us-east-1', accessKey: 'k', secretKey: 'old' };

  it('changes when only the secret rotates, so the cached client is replaced', () => {
    expect(s3Fingerprint({ ...cfg, secretKey: 'new' })).not.toBe(s3Fingerprint(cfg));
  });

  it('is stable for the same configuration and never carries the secret itself', () => {
    expect(s3Fingerprint(cfg)).toBe(s3Fingerprint({ ...cfg }));
    expect(s3Fingerprint(cfg)).not.toContain('old');
  });
});

describe('restore drill scratch-database capability', () => {
  it('parses the read-only CREATEDB probe answer', () => {
    expect(parseScratchCapability('t\n')).toBe(true);
    expect(parseScratchCapability('true')).toBe(true);
    expect(parseScratchCapability('f\n')).toBe(false);
    expect(parseScratchCapability('')).toBe(false);
  });

  it('names the remedy when the permission is missing and never blames the live database', () => {
    expect(scratchCapabilityDetail(true)).toContain('may create the isolated scratch database');
    expect(scratchCapabilityDetail(false)).toContain('may not create a database');
    expect(scratchCapabilityDetail(false)).toContain('live database was not touched');
  });
});


describe('restore upload path guard', () => {
  it('accepts only the server-generated temp archive', async () => {
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const name = 'sham-restore-123e4567-e89b-12d3-a456-426614174000.dump';
    expect(safeRestorePath(join(tmpdir(), name))).toBe(join(tmpdir(), name));
  });

  it('refuses arbitrary, traversing and differently named paths', async () => {
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const name = 'sham-restore-123e4567-e89b-12d3-a456-426614174000.dump';
    expect(() => safeRestorePath('/etc/passwd')).toThrow();
    expect(() => safeRestorePath(join(tmpdir(), '..', name))).toThrow();
    expect(() => safeRestorePath(join(tmpdir(), 'other.dump'))).toThrow();
    expect(() => safeRestorePath(join(tmpdir(), 'nested', name))).toThrow();
  });
});

import { BackupActivationService } from '../src/settings/backup-activation.service';
import { BackupSettingsController } from '../src/settings/backup-settings.controller';
import { RestoreDrillGuard } from '../src/settings/restore-drill.guard';
import { latestBackupRun, nextBackupAttempt, preservedBackupAttempts, screenBackupDue } from '../src/settings/backup-schedule';

describe('restore drill availability on the activation read', () => {
  const stored = {
    enabled: false, destination: 'local', schedule_hour: 2, retention_copies: 14,
    endpoint: '', bucket: '', region: 'us-east-1', access_key: '', has_secret: false,
    version: 3, updated_at: null, updated_by: null, last_run: null, last_restore: null,
  };
  const serviceWith = (canCreate: boolean) => {
    const door = { queryRows: async () => [{ j: stored }] };
    const access = { requireAdmin: async () => undefined };
    const svc = new BackupActivationService(door as never, access as never, {} as never);
    svc.scratchCapability = async () => ({ can_create: canCreate, detail: scratchCapabilityDetail(canCreate) });
    return svc;
  };

  it('merges restore_drill_available/detail into GET, so the screen knows before any upload', async () => {
    const ok = await serviceWith(true).get();
    expect(ok.restore_drill_available).toBe(true);
    expect(ok.restore_drill_detail).toContain('may create the isolated scratch database');
    expect(ok.version).toBe(3);
    const missing = await serviceWith(false).get();
    expect(missing.restore_drill_available).toBe(false);
    expect(missing.restore_drill_detail).toContain('may not create a database');
  });

  it('assertRestoreDrillReady refuses a missing CREATEDB grant with the remedy text', async () => {
    await expect(serviceWith(false).assertRestoreDrillReady()).rejects.toMatchObject({ opts: { detail: expect.stringContaining('may not create a database') } });
    await expect(serviceWith(true).assertRestoreDrillReady()).resolves.toBeUndefined();
  });
});

describe('restore drill pre-upload guard', () => {
  const ctxWith = (auth: unknown) => ({
    switchToHttp: () => ({ getRequest: () => ({ auth, header: () => undefined, ip: null }) }),
  }) as never;
  const auth = { user: { id: 'u1' }, session: { id: 's1', authMethod: 'local', twoFactor: false }, state: {}, ip: null, live: false };

  it('refuses a caller without edit on admin.settings before the drill check, so no upload streams', async () => {
    let drillChecks = 0;
    const activation = { assertRestoreDrillReady: async () => { drillChecks += 1; } };
    const door = { isAdminInOwnTransaction: async () => false };
    const guard = new RestoreDrillGuard(activation as never, door as never);
    await expect(guard.canActivate(ctxWith(auth))).rejects.toMatchObject({ code: 'action_forbidden', opts: { detail: 'You need edit on admin.settings.' } });
    expect(drillChecks).toBe(0);
  });

  it('runs the drill readiness check for an allowed caller and passes', async () => {
    let drillChecks = 0;
    const activation = { assertRestoreDrillReady: async () => { drillChecks += 1; } };
    const door = { isAdminInOwnTransaction: async (_prepare: unknown, module: string, action: string) => module === 'admin.settings' && action === 'edit' };
    const guard = new RestoreDrillGuard(activation as never, door as never);
    await expect(guard.canActivate(ctxWith(auth))).resolves.toBe(true);
    expect(drillChecks).toBe(1);
  });

  it('is attached to restore/run only; restore/test stays unguarded (it needs no CREATEDB)', () => {
    const runGuards = Reflect.getMetadata('__guards__', BackupSettingsController.prototype.restoreRun) as unknown[];
    expect(runGuards).toContain(RestoreDrillGuard);
    const testGuards = Reflect.getMetadata('__guards__', BackupSettingsController.prototype.restoreTest) as unknown[] | undefined;
    expect(testGuards ?? []).not.toContain(RestoreDrillGuard);
  });
});

describe('drive destination activation (12434)', () => {
  it('mints a signed service-account JWT for the Drive scope', async () => {
    const { generateKeyPairSync, verify } = await import('node:crypto');
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const jwt = driveJwt('backup@example.iam.gserviceaccount.com', pem, 1_700_000_000);
    const [h, c, s] = jwt.split('.');
    const claims = JSON.parse(Buffer.from(c!, 'base64url').toString());
    expect(claims.iss).toBe('backup@example.iam.gserviceaccount.com');
    expect(claims.scope).toContain('drive.file');
    expect(verify('RSA-SHA256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s!, 'base64url'))).toBe(true);
  });
});

describe('point 28: scheduled backup retry', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 27, h, m);
  it('is due at/after the hour, once a day on success', () => {
    expect(screenBackupDue({ scheduleHour: 2, runs: [null], now: at(1) })).toBe(false);
    expect(screenBackupDue({ scheduleHour: 2, runs: [null], now: at(2) })).toBe(true);
    expect(screenBackupDue({ scheduleHour: 2, runs: [], now: at(3) })).toBe(false);
    expect(screenBackupDue({ scheduleHour: 2, runs: [{ at: at(2).toISOString(), ok: true, attempts: 1 }], now: at(9) })).toBe(false);
  });
  it('retries a failure after an hour, at most three attempts a day', () => {
    const failed = { at: at(2).toISOString(), ok: false, attempts: 1 };
    expect(screenBackupDue({ scheduleHour: 2, runs: [failed], now: at(2, 30) })).toBe(false);
    expect(screenBackupDue({ scheduleHour: 2, runs: [failed], now: at(3) })).toBe(true);
    expect(screenBackupDue({ scheduleHour: 2, runs: [{ ...failed, attempts: 3 }], now: at(9) })).toBe(false);
    expect(nextBackupAttempt(failed, at(3))).toBe(2);
    expect(nextBackupAttempt(failed, new Date(2026, 11, 28, 2))).toBe(1);
    // A malformed stored count never unlocks unbounded retries.
    expect(nextBackupAttempt({ ...failed, attempts: Number.NaN }, at(3))).toBe(2);
    expect(screenBackupDue({ scheduleHour: 2, runs: [{ ...failed, attempts: -5 }], now: at(9) })).toBe(true);
    expect(nextBackupAttempt({ ...failed, attempts: -5 }, at(9))).toBe(2);
  });
  it('a manual run preserves the scheduled attempt count', () => {
    const failed = { at: at(2).toISOString(), ok: false, attempts: 2 };
    expect(preservedBackupAttempts(failed, at(5))).toBe(2);
    expect(preservedBackupAttempts(failed, new Date(2026, 11, 28, 5))).toBe(0);
    expect(preservedBackupAttempts(null, at(5))).toBe(0);
    // After a manual failure with no scheduled attempt yet, the scheduled
    // retry still runs an hour later with its full budget.
    const manual = { at: at(4).toISOString(), ok: false, attempts: preservedBackupAttempts(null, at(4)) };
    expect(screenBackupDue({ scheduleHour: 2, runs: [manual], now: at(5) })).toBe(true);
  });
});

describe('backup connector contract (999950)', () => {
  const cfg = {
    destination: 'drive', schedule_hour: 2, retention_copies: 14,
    endpoint: 'folder-1', bucket: '', region: 'us-east-1',
    access_key: 'svc@example.iam.gserviceaccount.com',
    backup_field_mapping: { name: 'name', custom_site: 'siteCode' },
    backup_conflict_policy: 'manual',
  };
  it('fingerprint changes on any config or secret edit, never carries the secret', () => {
    const a = backupConfigFingerprint(cfg, 'private-key');
    expect(backupConfigFingerprint({ ...cfg }, 'private-key')).toBe(a);
    expect(backupConfigFingerprint({ ...cfg, retention_copies: 7 }, 'private-key')).not.toBe(a);
    expect(backupConfigFingerprint(cfg, 'other-key')).not.toBe(a);
    expect(a).not.toContain('private-key');
  });
  it('reverse mapping covers custom fields and refuses prototype names', () => {
    expect(backupReverseMapping(cfg.backup_field_mapping, { name: 'b.dump', siteCode: 'S1' }))
      .toEqual({ name: 'b.dump', custom_site: 'S1' });
    const evil = backupReverseMapping(
      JSON.parse('{"__proto__":"x","name":"name"}') as Record<string, string>,
      { x: 'polluted', name: 'b.dump' });
    expect(evil).toEqual({ name: 'b.dump' });
  });
  it('pinned Drive fetch refuses non-Google and non-https hosts', async () => {
    await expect(pinnedDriveFetch('https://evil.example.com/token')).rejects.toThrow(/refused/);
    await expect(pinnedDriveFetch('http://www.googleapis.com/drive/v3/files')).rejects.toThrow(/refused/);
  });
});


describe('screen provisioning values (999952)', () => {
  it('accepts only absolute, sftp and s3 repository shapes', () => {
    expect(validRepoSpec('/mnt/backup/pgbackrest')).toBe(true);
    expect(validRepoSpec('sftp:backup@other.example:/srv/pg')).toBe(true);
    expect(validRepoSpec('s3:https://minio.example:9000/bucket-name')).toBe(true);
    expect(validRepoSpec('relative/path')).toBe(false);
    expect(validRepoSpec('/mnt/../etc')).toBe(false);
    expect(validRepoSpec('/mnt/a; rm -rf /')).toBe(false);
    expect(validRepoSpec('s3:ftp://minio.example/bucket-name')).toBe(false);
  });

  it('refuses system and live-data directories as local repositories', () => {
    expect(unsafeLocalRepoPath('/etc/pgbackrest')).toBe(true);
    expect(unsafeLocalRepoPath('/var/lib/postgresql/16/main')).toBe(true);
    expect(unsafeLocalRepoPath('/')).toBe(true);
    expect(unsafeLocalRepoPath('/srv/files/repo', ['/srv/files'])).toBe(true);
    expect(unsafeLocalRepoPath('/mnt/backup/repo', ['/srv/files'])).toBe(false);
    // A parent of a live directory is refused too: provisioning would
    // change the ownership of everything below it.
    expect(unsafeLocalRepoPath('/srv', ['/srv/files'])).toBe(true);
    expect(unsafeLocalRepoPath('/var/lib', [])).toBe(true);
    expect(unsafeLocalRepoPath('/var', [])).toBe(true);
    expect(unsafeLocalRepoPath('sftp:backup@other.example:/srv/pg')).toBe(false);
  });

  it('parses sftp repositories and fingerprints host keys', () => {
    expect(parseSftpRepo('sftp:backup@other.example:/srv/pg'))
      .toEqual({ user: 'backup', host: 'other.example', path: '/srv/pg' });
    expect(parseSftpRepo('/mnt/backup')).toBeNull();
    const blob = Buffer.from('host-key-material').toString('base64');
    expect(sshHostFingerprint(`other.example ssh-ed25519 ${blob}`)).toMatch(/^SHA256:[A-Za-z0-9+/]+$/);
    expect(sshHostFingerprint('not a key line')).toBe('');
  });

  it('takes the weekly copy on Sunday and the monthly copy on day 1 only', () => {
    const cfg = { pitr_weekly_repo: '/mnt/weekly', pitr_monthly_repo: '/mnt/monthly' };
    expect(pitrModesFor(cfg, new Date(2026, 11, 27))).toEqual(['full', 'weekly']); // Sunday
    expect(pitrModesFor(cfg, new Date(2026, 11, 1))).toEqual(['full', 'monthly']);
    expect(pitrModesFor(cfg, new Date(2026, 11, 28))).toEqual(['full']);
    expect(pitrModesFor({ pitr_weekly_repo: '', pitr_monthly_repo: '' }, new Date(2026, 10, 1)))
      .toEqual(['full']);
  });

  it('the one scheduler is due while any enabled copy lacks today success', () => {
    const at = (h: number, m = 0) => new Date(2026, 11, 27, h, m);
    const ok = { at: at(2).toISOString(), ok: true, attempts: 1 };
    const failed = { at: at(2).toISOString(), ok: false, attempts: 1 };
    expect(screenBackupDue({ scheduleHour: 2, now: at(1), runs: [null] })).toBe(false);
    expect(screenBackupDue({ scheduleHour: 2, now: at(2), runs: [null, null] })).toBe(true);
    expect(screenBackupDue({ scheduleHour: 2, now: at(9), runs: [ok, ok] })).toBe(false);
    // A copy enabled after another succeeded today is still due.
    expect(screenBackupDue({ scheduleHour: 2, now: at(9), runs: [ok, null] })).toBe(true);
    // A failure imposes the shared retry delay and budget on every copy.
    expect(screenBackupDue({ scheduleHour: 2, now: at(2, 30), runs: [failed, null] })).toBe(false);
    expect(screenBackupDue({ scheduleHour: 2, now: at(3), runs: [failed, null] })).toBe(true);
    expect(screenBackupDue({ scheduleHour: 2, now: at(9),
      runs: [{ ...failed, attempts: 3 }, null] })).toBe(false);
    expect(latestBackupRun([ok, failed])).toBe(failed);
    expect(latestBackupRun([null, undefined])).toBeNull();
  });
});

describe('atomic save/activate, recording and delete', () => {
  const runtimeCfg = {
    enabled: false, destination: 'local', schedule_hour: 2, retention_copies: 14,
    endpoint: '', bucket: '', region: 'us-east-1', access_key: '',
    secret_enc: '', pitr_s3_secret_enc: '', files_password_enc: '', files_s3_secret_enc: '',
    last_run: null, last_restore: null,
    pitr_enabled: false, pitr_repo1: '/mnt/backup/pgbackrest', pitr_repo2: '',
    pitr_weekly_repo: '', pitr_monthly_repo: '', pitr_s3_access_key: '',
    pitr_sftp_host_fingerprints: {}, pitr_provisioned: null, last_pitr_run: null,
    files_enabled: false, files_repository: '', files_s3_access_key: '',
    files_sftp_host_fingerprint: '', files_provisioned: null, last_files_run: null,
  };
  const activationJson = {
    ...runtimeCfg, has_secret: false, pitr_has_s3_secret: false,
    files_has_password: false, files_has_s3_secret: false,
    version: 1, updated_at: null, updated_by: null,
  };
  const harness = (provision: (body: Record<string, unknown>) => Promise<Record<string, unknown>>) => {
    const events: string[] = [];
    let version = 1;
    const text = (q: { strings?: string[] }) => (q.strings ?? []).join('?');
    // DbDoor accepts both Prisma.sql objects and tagged templates; the mock
    // normalises both call shapes to the same sql text and value list.
    const normalize = (q: unknown, rest: unknown[]): { sql: string; values: unknown[] } => (Array.isArray(q)
      ? { sql: (q as string[]).join('?'), values: rest }
      : { sql: text(q as { strings?: string[] }), values: (q as { values?: unknown[] }).values ?? [] });
    const door = {
      queryRows: async (q: unknown, ...rest: unknown[]) => {
        const { sql, values } = normalize(q, rest);
        if (sql.includes('backup_activation_save_all')) {
          const body = JSON.parse(String(values[0])) as Record<string, unknown>;
          events.push(`save:${String(body.enabled)}/${String(body.pitr_enabled)}/${String(body.files_enabled)}`);
          version += 1;
          return [{ j: { ...activationJson, version } }];
        }
        if (sql.includes('backup_connection_delete')) {
          events.push('db-delete');
          return [{ j: { deleted: true } }];
        }
        if (sql.includes('backup_activation_json')) return [{ j: { ...activationJson, version } }];
        throw new Error(`unexpected query: ${sql}`);
      },
      clientRows: async (q: unknown, ...rest: unknown[]) => {
        const { sql, values } = normalize(q, rest);
        if (sql.includes('backup_activation_runtime_json')) return [{ j: runtimeCfg }];
        if (sql.includes('backup_activation_touch')) {
          const result = JSON.parse(String(values[1])) as Record<string, unknown>;
          events.push(`touch:${String(values[0])}:disable_required=${String(result.disable_required ?? '')}`);
          return [{ j: {} }];
        }
        throw new Error(`unexpected client query: ${sql}`);
      },
    };
    const access = { requireAdmin: async () => undefined };
    const config = {
      totpEncKey: '', databaseUrl: 'postgresql://app:secret@127.0.0.1:5432/pmis',
      storage: { localDir: '/tmp/backup-test-store' }, anchorDir: '',
    };
    const svc = new BackupActivationService(door as never, access as never, config as never);
    const anySvc = svc as unknown as Record<string, unknown>;
    anySvc.test = async () => ({ ok: true, detail: 'ok' });
    anySvc.scratchCapability = async () => ({ can_create: true, detail: 'ok' });
    anySvc.provisionRequest = async (body: Record<string, unknown>) => {
      events.push(`helper:${String(body.action)}`);
      return provision(body);
    };
    return { svc, events };
  };
  const body = {
    enabled: true, destination: 'local', pitr_enabled: true,
    pitr_repo1: '/mnt/backup/pgbackrest', reason: 'atomic activation test',
  };

  it('stages disabled, provisions, records, and only then activates', async () => {
    const { svc, events } = harness(async () => ({ ok: true, provisioned: true }));
    await svc.put('*', body);
    expect(events).toEqual([
      'save:false/false/false',
      'helper:provision',
      'touch:pitr_provisioned:disable_required=false',
      'save:true/true/false',
    ]);
  });

  it('a failed provision stays disabled, disables archiving and records it', async () => {
    const { svc, events } = harness(async (b) => (b.action === 'provision'
      ? { ok: false, detail: 'stanza failed', disable_required: true }
      : { ok: true, provisioned: false }));
    await expect(svc.put('*', body)).rejects.toThrow();
    expect(events).toEqual([
      'save:false/false/false',
      'helper:provision',
      'touch:pitr_provisioned:disable_required=true',
      'helper:disable',
      'touch:pitr_provisioned:disable_required=false',
    ]);
  });

  it('a failed disable is recorded as disable_required, never activated', async () => {
    const { svc, events } = harness(async () => ({ ok: false, detail: 'restart failed', disable_required: true }));
    await expect(svc.put('*', body)).rejects.toThrow();
    expect(events).not.toContain('save:true/true/false');
    expect(events[events.length - 1]).toBe('touch:pitr_provisioned:disable_required=true');
  });

  it('delete purges and records before the database delete, even with no record', async () => {
    const { svc, events } = harness(async () => ({ ok: true, provisioned: false, purged: true }));
    await svc.deleteConnection({ reason: 'complete delete test' });
    expect(events).toEqual([
      'helper:purge',
      'touch:pitr_provisioned:disable_required=false',
      'touch:files_provisioned:disable_required=',
      'db-delete',
    ]);
  });

  it('a failed purge records disable_required and deletes nothing', async () => {
    const { svc, events } = harness(async () => ({ ok: false, detail: 'helper down' }));
    await expect(svc.deleteConnection({ reason: 'complete delete test' })).rejects.toThrow();
    expect(events).toEqual([
      'helper:purge',
      'touch:pitr_provisioned:disable_required=true',
    ]);
  });
});

describe('atomic files, download sink and SFTP key pair', () => {
  it('the Drive probe boundary carries no internal name', () => {
    const { boundary, body } = driveProbeBody('folder-1');
    expect(boundary).toMatch(/^backup-[0-9a-f-]{36}$/);
    expect(body).toContain(`--${boundary}--`);
  });

  it('streamToFile resolves after finish and removes a failed partial', async () => {
    const { mkdtemp, readFile, readdir } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { Readable } = await import('node:stream');
    const dir = await mkdtemp(join(tmpdir(), 'backup-sink-'));
    const ok = join(dir, 'ok.dump');
    await streamToFile(Readable.from(['abc', 'def']), ok);
    expect(await readFile(ok, 'utf8')).toBe('abcdef');
    const bad = join(dir, 'bad.dump');
    const failing = new Readable({
      read() { this.push('partial'); this.destroy(new Error('connection reset')); },
    });
    await expect(streamToFile(failing, bad)).rejects.toThrow('connection reset');
    expect(await readdir(dir)).toEqual(['ok.dump']);
  });

  it('copyFileAtomic lands complete via temp+rename and leaves no temp', async () => {
    const { mkdtemp, readFile, readdir, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = await mkdtemp(join(tmpdir(), 'backup-copy-'));
    const src = join(dir, 'src.dump');
    await writeFile(src, 'complete-dump');
    await copyFileAtomic(src, join(dir, 'backup-1.dump'));
    expect(await readFile(join(dir, 'backup-1.dump'), 'utf8')).toBe('complete-dump');
    await expect(copyFileAtomic(join(dir, 'missing.dump'), join(dir, 'backup-2.dump')))
      .rejects.toThrow();
    expect((await readdir(dir)).sort()).toEqual(['backup-1.dump', 'src.dump']);
  });

  it('ensureSftpKeyPair validates, re-derives and regenerates a corrupt key', async () => {
    const { access, mkdtemp, readFile, readdir, writeFile } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    if (!await access('/usr/bin/ssh-keygen').then(() => true).catch(() => false)) return;
    const dir = await mkdtemp(join(tmpdir(), 'backup-key-'));
    const pub = await ensureSftpKeyPair(dir, 'id_ed25519', 'stored-files-backup');
    expect(pub).toMatch(/^ssh-ed25519 [A-Za-z0-9+/=]+ stored-files-backup$/);
    // Same valid key is kept; a corrupt public half is re-derived.
    await writeFile(join(dir, 'id_ed25519.pub'), 'ssh-ed25519 AAAA corrupt\n');
    expect(await ensureSftpKeyPair(dir, 'id_ed25519', 'stored-files-backup')).toBe(pub);
    // A corrupt private key is regenerated through temp files, never trusted.
    await writeFile(join(dir, 'id_ed25519'), 'not a key\n');
    const renewed = await ensureSftpKeyPair(dir, 'id_ed25519', 'stored-files-backup');
    expect(renewed).not.toBe(pub);
    expect(await readFile(join(dir, 'id_ed25519.pub'), 'utf8')).toContain(renewed.split(' ')[1]!);
    expect((await readdir(dir)).sort()).toEqual(['id_ed25519', 'id_ed25519.pub']);
  });
});
