import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fieldAria, fieldErrorId } from './fields';

// SKILLS-FIX-20261218-14: a server field error must be announced with its
// field, not only printed beside it. FieldErr and every inline/summary
// field-error alert carry id={fieldErrorId(path)}; the control spreads
// fieldAria(errs, path) for aria-invalid + aria-describedby. Form-level
// alerts (a failed save with no field path) stay unlinked on purpose:
// linking them to one field would be a semantic error.
function tsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsxFiles(p));
    else if (name.endsWith('.tsx') && !name.includes('.test.')) out.push(p);
  }
  return out;
}

describe('field error aria wiring (SKILLS-FIX-20261218-14)', () => {
  it('fieldErrorId is stable and fieldAria links only on error', () => {
    expect(fieldErrorId('/thresholds/rate_cap')).toBe('field-error-thresholds-rate_cap');
    expect(fieldAria({}, '/name')).toEqual({ 'aria-invalid': undefined, 'aria-describedby': undefined });
    expect(fieldAria({ '/name': 'required' }, '/name')).toEqual({ 'aria-invalid': true, 'aria-describedby': 'field-error-name' });
    expect(fieldAria({ '/name': 'required' }, '/name', 'name-hint')['aria-describedby']).toBe('name-hint field-error-name');
  });
  it('no field-error alert in src lacks an id', () => {
    const src = join(process.cwd(), 'src');
    const bad: string[] = [];
    for (const f of tsxFiles(src)) {
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (!line.includes('role="alert"') || line.includes('id=')) return;
        if (/\berrs\[|\berrAt\(|fieldError\.|Object\.(entries|keys)\(errs\)/.test(line) && !line.includes('Object.keys(errs).length')) {
          bad.push(`${relative(src, f)}:${i + 1}`);
        }
      });
    }
    expect(bad).toEqual([]);
  });
  it('no local field/group validation alert lacks an id', () => {
    // Form/query/copy/probe failures stay unlinked on purpose (no single
    // field owns them); a validation alert about a field or group must
    // carry an id its control(s) reference with aria-describedby.
    const src = join(process.cwd(), 'src');
    const bad: string[] = [];
    const validation = /required|invalid|mismatch|weak|_bad|Bad\b|dup_skill|cycle_found|needs_choice|must_100|min_exceeds_max|fieldError\./;
    const formLevel = /isError|copy_failed|probe_failed|errors\.generic|login\.error|no_data/;
    for (const f of tsxFiles(src)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/role="alert"/g)) {
        const tagStart = text.lastIndexOf('<', m.index);
        const tagEnd = text.indexOf('>', m.index);
        if (text.slice(tagStart, tagEnd).includes('id=')) continue;
        const window = text.slice(Math.max(0, m.index - 160), m.index + 260);
        if (validation.test(window) && !formLevel.test(window)) {
          bad.push(`${relative(src, f)}:${text.slice(0, m.index).split('\n').length}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
  it('FieldErr carries the id and controls spread fieldAria', () => {
    const src = join(process.cwd(), 'src');
    const calendar = readFileSync(join(src, 'pages/settings/Calendar.tsx'), 'utf8');
    expect(calendar).toContain('id={fieldErrorId(path)}');
    let spreads = 0;
    for (const f of tsxFiles(src)) spreads += readFileSync(f, 'utf8').split('{...fieldAria(').length - 1;
    expect(spreads).toBeGreaterThanOrEqual(130);
  });
});
