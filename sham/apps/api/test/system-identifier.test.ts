import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SYSTEM_IDENTIFIER } from '../src/settings/system-identifier';

/**
 * Owner decision 2026-12-16 (decision 341): the standard footer notice reads
 * the internal code identifier from its one source, never a literal in the
 * footer and never a customer setting (settings/API/database cannot change it).
 */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('internal code identifier single source', () => {
  it('is defined once in the canonical source, with a byte-identical web twin', () => {
    expect(SYSTEM_IDENTIFIER).toBe('Sham');
    const source = read('apps/api/src/settings/system-identifier.ts');
    expect(read('packages/contracts/src/shared/system-identifier.ts')).toBe(source);
    const baseline = JSON.parse(read('tools/quality/architecture/baseline.json')) as { sharedTwins: Record<string, string> };
    expect(baseline.sharedTwins['sham/apps/api/src/settings/system-identifier.ts'])
      .toBe('sham/packages/contracts/src/shared/system-identifier.ts');
  });

  it('every footer consumer reads it from the source, with no literal in the footer', () => {
    for (const file of [
      'apps/api/src/settings/client-setup.service.ts',
      'apps/web/src/lib/systemFooter.ts',
      'apps/web/src/mocks/handlers.settings.state.ts', // the footer state split out of handlers.settings.ts
    ]) {
      const text = read(file);
      expect(text, file).toContain('SYSTEM_IDENTIFIER');
      expect(text, file).not.toContain("identifier: 'Sham'");
    }
    // The web API client holds no identifier value of its own: it receives it from the API and
    // types it with the one identifier type, so a literal there would not compile.
    const clientSetup = read('apps/web/src/api/clientSetup.ts');
    expect(clientSetup).toContain("import type { SystemIdentifier } from '@/lib/engines';");
    expect(clientSetup).toContain('identifier: SystemIdentifier;');
    for (const file of [
      'apps/api/src/settings/client-setup.service.ts',
      'apps/web/src/lib/systemFooter.ts',
      'apps/web/src/api/clientSetup.ts',
      'apps/web/src/components/SystemFooter.tsx',
      'apps/web/src/pages/SystemFooterPage.tsx',
      'apps/web/src/pages/settings/ClientSetup.tsx',
    ]) {
      expect(read(file), file).not.toContain('Sham');
    }
  });

  it('is not a customer setting: write door refuses it and the database carries no literal', () => {
    const service = read('apps/api/src/settings/client-setup.service.ts');
    const footerBody = service.slice(service.indexOf('const footerBody'), service.indexOf('const PUBLIC_LIMIT_PER_IP'));
    expect(footerBody).toContain('}).strict();');
    expect(footerBody).not.toContain('identifier');
    expect(service).toContain('identifier: SYSTEM_IDENTIFIER');
    const migration = read('db/sql/12309_system_identifier_footer.sql');
    expect(migration).not.toContain('Sham');
    expect(read('apps/api/prisma/migrations/12309_system_identifier_footer/migration.sql')).toBe(migration);
  });
});
