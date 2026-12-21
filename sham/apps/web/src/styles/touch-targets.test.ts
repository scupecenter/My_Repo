import { readFileSync } from 'node:fs';
import { resolve as path } from 'node:path';
import { describe, expect, it } from 'vitest';

// SKILLS-FIX-20261218-12: coarse pointers get 44px .btn/.input targets and 16px
// input text, desktop density unchanged. The coarse rule must stay UNLAYERED:
// inside @layer components a min-h-9/py-1 utility (utilities layer) on the same
// element would shrink the target back under 44px. Read as text, like
// contrast.test.ts (vitest returns an empty string for CSS imports).
const index = readFileSync(path(process.cwd(), 'src/styles/index.css'), 'utf8');
const tokens = readFileSync(path(process.cwd(), 'src/styles/tokens.css'), 'utf8');

describe('touch targets (coarse pointer)', () => {
  it('gives .btn/.input 44px and inputs 16px text on coarse pointers only', () => {
    const coarse = index.match(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/);
    expect(coarse).not.toBeNull();
    expect(coarse![1]).toContain('.btn, .input { min-height: 44px; }');
    expect(coarse![1]).toContain('.input { font-size: 16px; }');
  });
  it('keeps the coarse rule unlayered, after the components layer', () => {
    const at = index.indexOf('@media (pointer: coarse)');
    const components = index.indexOf('@layer components');
    expect(at).toBeGreaterThan(components);
    // No @layer opens between the components layer's closing and the media rule:
    // the rule sits at top level, so it wins over layered min-h utilities.
    expect(index.slice(components, at)).toContain('\n}\n');
    expect(index.lastIndexOf('@layer', at)).toBe(components);
  });
  it('base text size is the tokens scale: --text-base 14px (15px field brand)', () => {
    expect(tokens).toContain('--text-base:14px;');
    expect(tokens).toMatch(/\[data-brand=field\]\{\s*--text-base:15px;/);
    expect(index).toContain('html { font-family: var(--font); font-size: var(--text-base); }');
  });
});
