import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * TEST2-23 guard: a page that fetches directly (useQuery / useQueries / api.get)
 * must show loading and error states, and an empty state when it renders a
 * list. Form/settings pages that render one object are exempt from the empty
 * state only, each with its reason; loading and error have no exemptions.
 */
const PAGES = join(__dirname);
const LOADING = /isLoading|isPending|LoadingSkeleton|ScreenSkeleton|QueryFallback|QueryStates|Skeleton|loading=|aria-busy|common\.loading/;
const ERROR = /isError|QueryError|ErrorState|QueryStates|role="alert"|\.error|errText/;
const EMPTY = /EmptyState|NoResults|QueryStates|empty|length === 0|length==0/;
/** One-object form/settings pages: there is no list that could be empty. */
const NO_EMPTY: Record<string, string> = {
  'ChangePassword.tsx': 'password form',
  'EmployeeId.tsx': 'single-field form',
  'MockM365.tsx': 'mock sign-in picker, fixed account list',
  'PmoRisk.tsx': 'risk panels render their own empty states',
  'SystemFooterPage.tsx': 'single footer document, unavailable state instead',
  'settings/ConnectMobileSettings.tsx': 'settings form',
  'settings/PmoAllocationSettings.tsx': 'settings form',
  'settings/PmoRiskSettings.tsx': 'settings form',
  'settings/studio/StudioAdd.tsx': 'add form; the studio parent loads the version',
};

function pageFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) return pageFiles(full, rel);
    return name.endsWith('.tsx') && !name.includes('.test.') ? [rel] : [];
  });
}

describe('fetching pages show loading, error and empty states (TEST2-23)', () => {
  const fetching = pageFiles(PAGES)
    .map((rel) => ({ rel, src: readFileSync(join(PAGES, rel), 'utf8') }))
    .filter(({ src }) => /useQuery|useQueries|api\.get/.test(src));

  it('inventories the direct-fetching pages', () => {
    expect(fetching.length).toBeGreaterThan(20);
  });

  it.each(fetching.map(({ rel }) => rel))('%s has loading and error states', (rel) => {
    const src = readFileSync(join(PAGES, rel), 'utf8');
    expect(LOADING.test(src), `${rel} loading`).toBe(true);
    expect(ERROR.test(src), `${rel} error`).toBe(true);
  });

  it.each(fetching.map(({ rel }) => rel))('%s has an empty state or a documented reason', (rel) => {
    const src = readFileSync(join(PAGES, rel), 'utf8');
    expect(EMPTY.test(src) || rel in NO_EMPTY, `${rel} empty`).toBe(true);
  });
});
