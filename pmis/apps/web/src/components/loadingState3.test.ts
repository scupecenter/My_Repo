import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Third set: Site-area components use the shared QueryFallback for loading.
const FILES = ['../pages/Site.tsx', 'SiteMap.tsx', 'SiteSnags.tsx', 'SiteDismantle.tsx', 'SiteRelationsMap.tsx', 'SiteLinkedRecords.tsx', 'EntityRelated.tsx', 'WorkflowLocks.tsx'];

describe('loading state, third set', () => {
  it.each(FILES)('%s uses QueryFallback', (f) => {
    const s = readFileSync(join(__dirname, f), 'utf8');
    expect(s).toContain('<QueryFallback queries={[');
    expect(s).not.toMatch(/<p className="(text-sm |text-xs )?text-mute"( data-testid="[\w-]+")?>\{t\(['"]common\.loading['"]\)\}<\/p>/);
  });
});
