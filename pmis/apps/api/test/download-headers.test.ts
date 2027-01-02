import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** S-7 (security review): every file download goes through downloadHeaders (documents/naming.ts), so a new route cannot forget the disposition or nosniff headers. */
const SRC = join(__dirname, '..', 'src');

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

describe('download headers (S-7)', () => {
  it('no controller sets Content-Disposition or nosniff directly; downloadHeaders does it', () => {
    const hits: string[] = [];
    for (const f of walk(SRC)) {
      if (f.endsWith('documents/naming.ts') || f.endsWith('common/request-id.ts')) continue; // the helper itself and the global JSON header layer
      if (!f.includes('.controller.')) continue;
      for (const [i, line] of readFileSync(f, 'utf8').split('\n').entries()) {
        if (/setHeader\('Content-Disposition'/.test(line) || /setHeader\('X-Content-Type-Options'/.test(line)) hits.push(`${f}:${i + 1}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('StreamableFile responses do not carry their own disposition option (downloadHeaders owns it)', () => {
    const hits: string[] = [];
    for (const f of walk(SRC)) {
      if (!f.includes('.controller.')) continue;
      for (const [i, line] of readFileSync(f, 'utf8').split('\n').entries()) {
        if (/new StreamableFile\([^)]*disposition:/.test(line)) hits.push(`${f}:${i + 1}`);
      }
    }
    expect(hits).toEqual([]);
  });
});
