import type { NestExpressApplication } from '@nestjs/platform-express';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrationsWord, shippedMigrationLevel } from '../src/health/health-checks';
import { API, startApp } from './helpers';

describe('migration level words', () => {
  it('compares the recorded level with the shipped one', () => {
    expect(migrationsWord('0900_x', '0900_x')).toBe('ok');
    expect(migrationsWord('0901_y', '0900_x')).toBe('ok');
    expect(migrationsWord('0899_w', '0900_x')).toBe('behind');
    expect(migrationsWord(null, '0900_x')).toBe('unmanaged');
    expect(migrationsWord('0900_x', null)).toBe('unmanaged');
  });
  it('reads the newest folder name of a migrations directory', () => {
    const d = mkdtempSync(join(tmpdir(), 'health-mig-'));
    for (const n of ['0002_b', '0010_c', '0001_a']) mkdirSync(join(d, n));
    writeFileSync(join(d, 'migration_lock.toml'), 'x');
    expect(shippedMigrationLevel(d)).toBe('0010_c');
    expect(shippedMigrationLevel(join(d, 'missing'))).toBeNull();
  });
});

describe('GET /health', () => {
  let app: NestExpressApplication;
  beforeAll(async () => { app = await startApp(); });
  afterAll(async () => { await app.close(); });

  it('answers words for the database, migrations, storage and the PDF engine, and nothing else', async () => {
    const r = await request(app.getHttpServer()).get(`${API}/health`);
    expect(r.status).toBe(200);
    expect(r.body.checks.database).toBe('ok');
    expect(r.body.checks.storage).toBe('ok');
    expect(r.body.checks.migrations).toBe('unmanaged');   // the test database is built by global-setup, not by the installer
    expect(['ok', 'missing', 'disabled']).toContain(r.body.checks.pdf);   // the central pmo_exports switch may disable the engine
    expect(['ok', 'locked']).toContain(r.body.checks.seal);   // ARC-06 seal vault word
    expect(['ok', 'missing']).toContain(r.body.checks.trust);   // RUN-01 vendor trust word; missing degrades, never blocks boot
    expect(Object.keys(r.body.checks).sort()).toEqual(['database', 'integrity', 'jobs', 'mail', 'migrations', 'pdf', 'seal', 'storage', 'trust']);
    expect(Object.keys(r.body.checks).sort()).toEqual(['database', 'integrity', 'jobs', 'mail', 'migrations', 'pdf', 'slo', 'storage']);
    expect(r.body.checks.slo).toBe('disabled');   // item 79 feature flag OFF by default
    expect(JSON.stringify(r.body)).not.toMatch(/\/|@|prisma|\d{4}_/);
  });
});
