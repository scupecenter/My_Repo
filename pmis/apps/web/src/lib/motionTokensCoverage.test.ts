import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// MO-6 sweep guard (2026-12-02): every transition or animation in the app styles uses the MO-1 role tokens (--motion-micro/panel/page/slow, or a
// calc() scaled by --motion-speed), so the motion level and speed choices of #946 reach it. A fixed duration (`.15s`, `200ms`) outside the list
// below fails this test until it is converted or listed with its reason. styles/motion.css defines the tokens and the reduced-motion kill-switch
// and is not scanned; design mocks (design/, docs/reference/legacy-dashboard/) are not the app.
const FIXED = /(?:transition|animation)(?:-duration)?\s*:[^;}]*?\b\d+(?:\.\d+)?m?s\b/;
const SCALED = /calc\([^)]*var\(--motion-speed\)/;
const ALLOWED: Record<string, string> = {
  // none: the ambient loops now run on --motion-loop-* tokens (speed only)
};
function cssFiles(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) cssFiles(p, out);
    else if (/\.css$/.test(n) && n !== 'motion.css') out.push(p);
  }
  return out;
}
function* decls(css: string): Generator<string> {
  // innermost rule bodies only, so declarations inside @media blocks are scanned too
  for (const m of css.matchAll(/{([^{}]*)}/g)) {
    for (const part of m[1].split(';')) if (FIXED.test(part) && !SCALED.test(part)) yield part.trim();
  }
}
describe('MO-6: no fixed-duration motion outside the role tokens', () => {
  it('styles use the motion tokens or a listed exception', () => {
    const bad: string[] = [];
    for (const f of cssFiles(join(__dirname, '..', 'styles'))) {
      for (const d of decls(readFileSync(f, 'utf8'))) {
        if (!Object.keys(ALLOWED).some((a) => d.includes(a.split('{').pop()!))) bad.push(`${f}: ${d}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('tsx inline styles use the motion tokens', () => {
    const bad: string[] = [];
    const walk = (dir: string): void => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) {
          for (const m of readFileSync(p, 'utf8').matchAll(/transition:\s*'[^']*'/g)) if (FIXED.test(m[0]) && !SCALED.test(m[0])) bad.push(`${p}: ${m[0]}`);
        }
      }
    };
    walk(join(__dirname, '..'));
    expect(bad).toEqual([]);
  });
  it('Tailwind utilities run on the tokens and no class sets a fixed duration', () => {
    const cfg = readFileSync(join(__dirname, '..', '..', 'tailwind.config.js'), 'utf8');
    expect(cfg).toMatch(/transitionDuration:\s*{\s*DEFAULT:\s*'var\(--motion-fast\)'/);
    for (const n of ['spin', 'ping', 'pulse', 'bounce']) expect(cfg).toMatch(new RegExp(`${n}:\\s*'${n} calc\\([^)]*var\\(--speed-factor`));
    const bad: string[] = [];
    const walk = (dir: string): void => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) {
          for (const m of readFileSync(p, 'utf8').matchAll(/(?<![\w-])(?:duration|delay)-(?:\d+|\[[^\]]+\])/g)) bad.push(`${p}: ${m[0]}`);
        }
      }
    };
    walk(join(__dirname, '..'));
    expect(bad).toEqual([]);
  });
});
