import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CacheBusService, CACHE_BUS_GROUPS, isCacheBusGroup } from '../src/platform/cache-bus.service';

const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('CORE-16 cache bus', () => {
  it('dispatches each group only to its registered caches', () => {
    const bus = new CacheBusService({ databaseUrl: 'postgres://unused' } as never);
    const cleared: string[] = [];
    bus.register('settings', () => cleared.push('settings'));
    bus.register('users', () => cleared.push('users'));
    bus.register('roles', () => cleared.push('roles'));
    bus.register('permissions', () => cleared.push('permissions'));
    expect(bus.dispatch('users')).toBe(1);
    expect(cleared).toEqual(['users']);
    expect(bus.dispatch('unknown')).toBe(0);
    expect(CACHE_BUS_GROUPS).toEqual(['settings', 'users', 'roles', 'permissions']);
    expect(isCacheBusGroup('permissions')).toBe(true);
    expect(bus.status()).toMatchObject({ channel: 'cache_invalidate', events: 1, last_group: 'users' });
  });

  it('LISTENs on cache_invalidate and registers dashboard + user-state clears', () => {
    const bus = read('apps/api/src/platform/cache-bus.service.ts');
    expect(bus).toContain("LISTEN cache_invalidate");
    const ops = read('apps/api/src/settings/architecture-ops.service.ts');
    expect(ops).toContain('cacheBus.register');
    expect(ops).toContain('userState.invalidateAll()');
    expect(ops).toContain('cache_stamp_json()');
    expect(ops).toContain('cache_bus: this.cacheBus.status()');
  });

  it('migration and mirror are identical and send users/roles/permissions groups', () => {
    const mig = read('apps/api/prisma/migrations/202612312405_core16_cache_bus/migration.sql');
    const mirror = read('db/sql/202612312405_core16_cache_bus.sql');
    expect(mirror).toBe(mig);
    for (const g of ["'users','users'", "'roles','roles'", "'permissions','permission_profiles'", 'cache_stamp_json', 'count(*)']) {
      expect(mig).toContain(g);
    }
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.cache_stamp_json() FROM PUBLIC');
  });

  it('the four per-process windows moved to the PostgreSQL limiter', () => {
    expect(read('apps/api/src/trust/oauth-service.ts')).not.toContain('QuotaWindow');
    expect(read('apps/api/src/trust/trust-conditional.service.ts')).toContain('rateLimiter.hit(`oauth:');
    expect(read('apps/api/src/imports/excel-upload-gate.ts')).toContain('configureExcelRateLimitDoor');
    expect(read('apps/api/src/imports/excel-upload-gate.ts')).not.toContain('new Map');
    expect(read('apps/api/src/security-completion/build-guard.ts')).not.toContain('SlidingWindowLimiter');
    expect(read('apps/api/src/security-completion/build-guard.interceptor.ts')).toContain('rateLimiter.hit(key, limit, windowMs)');
    expect(read('apps/api/src/integrations/inbound.signing.ts')).not.toContain('createPreLimiter');
    expect(read('apps/api/src/app.factory.ts')).toContain('pre:inbound-file:');
    expect(read('apps/api/src/app.factory.ts')).toContain('pre:large-body:');
  });
});
