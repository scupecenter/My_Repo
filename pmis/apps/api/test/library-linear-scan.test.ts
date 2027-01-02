import { describe, expect, it } from 'vitest';
import { renderForm } from '../src/library/render';
import { checkTemplate, sanitizeHtml } from '../src/library/sanitize';

/** Audit L-4: templates (admin-only, up to 3 MB) are read in linear time; an unclosed `{{` or tag no longer costs a scan to the end per start. */
const MB3 = 3 * 1024 * 1024;
const fast = (f: () => unknown): number => { const t = Date.now(); f(); return Date.now() - t; };

describe('renderForm reads in linear time', () => {
  it.each([['{{a ', 4], ['{{{a ', 5], ['{{#if a ', 8], ['{{/if', 5]])('3 MB of %j is read in under 3 s', (unit, n) => {
    expect(fast(() => renderForm((unit as string).repeat(MB3 / (n as number)), {}))).toBeLessThan(3000);
  });
  it('keeps the language: escaping, raw only for the server copies, blocks, else, stray closes, dotted paths', () => {
    const d = { a: 1, l: [{ b: 'x<' }, { b: 'y' }], p: { q: 'Q' }, doc: { ref_no_css: 'R' } };
    expect(renderForm('{{p.q}}|{{{p.q}}}|{{{doc.ref_no_css}}}', d).html).toBe('Q|Q|R');
    expect(renderForm('{{#each l}}[{{b}}]{{else}}none{{/each}}', d).html).toBe('[x&lt;][y]');
    expect(renderForm('{{#if zz}}A{{else}}B{{/if}}{{/if}}{{else}}', d).html).toBe('B');
    expect(renderForm('a {{missing}} b {{ unclosed', d)).toEqual({ html: 'a  b {{ unclosed', missing: ['missing'] });
  });
  it('nesting beyond the cap is dropped and reported, not recursed into', () => {
    const r = renderForm('{{#if a}}'.repeat(2000) + 'x' + '{{/if}}'.repeat(2000), { a: 1 });
    expect(r.missing.some((m) => m.startsWith('(nesting deeper'))).toBe(true);
  });
});

describe('sanitizer and template check read in linear time', () => {
  it.each([['<a b="', 6], ['<a ', 3], ['{{#if a ', 8]])('3 MB of %j is read in under 3 s', (unit, n) => {
    const s = (unit as string).repeat(MB3 / (n as number));
    expect(fast(() => sanitizeHtml(s))).toBeLessThan(3000);
    expect(fast(() => checkTemplate(s))).toBeLessThan(3000);
  });
  it('an unclosed url( in a style is read in linear time and still removed', () => {
    const s = `<style>${'url('.repeat(MB3 / 4)}</style>`;
    expect(fast(() => sanitizeHtml(s))).toBeLessThan(3000);
    expect(sanitizeHtml('<style>a{background:url(http://x/y.png)}</style>').removed).toContain('css: url()');
  });
  it('the allow-list result is unchanged for ordinary input', () => {
    expect(sanitizeHtml('<p style="color:red" onclick="x">a &amp; b</p><script>x</script>').html).toBe('<p style="color:red">a &amp; b</p>');
    expect(checkTemplate('<td>{{#if a}}<b>{{x}}</b>{{else}}-{{/if}}</td>')).toEqual([]);
  });
});
