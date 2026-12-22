import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// N-020 (lazy route splitting): App.tsx declares the pages behind the staff shell with React.lazy and keeps the
// boot-path screens (login, session gates, shell, home) in the entry chunk. Source-level checks, no DOM needed.

const src = readFileSync(resolve(__dirname, 'App.tsx'), 'utf8');
const lazyDecls = [...src.matchAll(/const\s+(\w+)\s*=\s*lazy\(\(\)\s*=>\s*import\('([^']+)'\)/g)].map((m) => ({ name: m[1], target: m[2] }));
const staticImports = [...src.matchAll(/^import\s+(?:type\s+)?\{?([^}]*?)\}?\s+from\s+'([^']+)';?$/gm)];
const staticNames = new Set(staticImports.flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop() ?? '').filter(Boolean)));

function resolveTarget(t: string): string[] {
  const base = t.startsWith('@/') ? resolve(__dirname, t.slice(2)) : resolve(__dirname, t);
  return [`${base}.tsx`, `${base}.ts`, resolve(base, 'index.tsx'), resolve(base, 'index.ts')];
}

describe('App route splitting (N-020)', () => {
  it('declares the staff-shell pages as lazy imports', () => {
    expect(lazyDecls.length).toBeGreaterThanOrEqual(70);
  });

  it('every lazy import points at a file that exists', () => {
    const missing = lazyDecls.filter((d) => !resolveTarget(d.target).some((p) => existsSync(p))).map((d) => `${d.name} -> ${d.target}`);
    expect(missing).toEqual([]);
  });

  it('keeps only Login eager (entry chunk); the other boot/session-gate screens are lazy (SKILLS-FIX-20261218-18)', () => {
    expect(staticNames.has('Login'), 'Login must stay a static import').toBe(true);
    expect(lazyDecls.some((d) => d.name === 'Login'), 'Login must not be lazy').toBe(false);
    const lazyScreens = ['Portal', 'Home', 'Shell', 'ChangePassword', 'InviteAccept', 'ConnectExternalAccept', 'EmployeeId', 'ForgotPassword', 'ResetPassword', 'Pending', 'AnnouncementPopup'];
    for (const n of lazyScreens) {
      expect(lazyDecls.some((d) => d.name === n), `${n} must be lazy`).toBe(true);
      expect(staticNames.has(n), `${n} must not be a static import`).toBe(false);
    }
  });

  it('no page is both a static import and a lazy declaration', () => {
    const both = lazyDecls.filter((d) => staticNames.has(d.name)).map((d) => d.name);
    expect(both).toEqual([]);
  });

  it('every Routes block sits inside a Suspense boundary with a fixed-size skeleton, never a blank page', () => {
    const routes = src.match(/<Routes>/g)?.length ?? 0;
    const wrapped = src.match(/<Suspense fallback=\{<ScreenSkeleton \/>\}>/g)?.length ?? 0;
    expect(routes).toBeGreaterThan(0);
    expect(wrapped).toBe(routes);
    expect(src).not.toContain('fallback={null}');
    // A failed lazy chunk lands on the safe error boundary (retry reloads), never a blank page.
    expect(src.match(/<RouteErrorBoundary>/g)?.length ?? 0).toBe(routes);
  });
});
