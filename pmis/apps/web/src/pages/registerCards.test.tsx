import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Narrow-width card layout of the register list: the hooks exist in the page and the media query in the stylesheet.
const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('register list card layout (narrow width)', () => {
  it('rows, header and cells carry the card hooks', () => {
    const s = src('./Register.tsx');
    expect(s).toContain('className="reg-head"');
    expect(s).toContain('className="reg-cards"');
    expect(s).toContain('reg-card grid');
    expect(s).toContain('data-label=');
    expect(s).toContain('register-select-all-narrow');
  });
  it('the stylesheet turns rows into cards only below md and hides the table header there', () => {
    const c = src('../styles/index.css');
    const i = c.indexOf('@media screen and (max-width: 767px)');
    expect(i).toBeGreaterThan(-1);
    const block = c.slice(i);
    expect(block).toContain('.reg-head { display: none; }');
    expect(block).toContain('.reg-cards .reg-card');
    expect(block).toContain('attr(data-label)');
    expect(block).toContain('.reg-selectall { display: flex; }');
    expect(c.slice(0, i)).toContain('.reg-selectall { display: none; }');
  });
});
