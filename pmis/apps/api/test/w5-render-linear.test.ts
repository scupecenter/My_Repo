import { describe, expect, it } from 'vitest';
import { renderForm } from '../src/library/render';

/**
 * L-4: the Library renderer scans templates with plain indexOf passes, not a lazy-alternation regex
 * (a template full of unmatched `{{` made that regex quadratic). These cases pin the grammar quirks the
 * scan must keep, and the two shapes that used to blow up render in linear time.
 */
describe('L-4: the linear template scanner', () => {
  it('keeps the template grammar, quirks included', () => {
    const ctx = { name: 'A<b>', items: [{ name: 'one' }, { name: 'two' }], empty: [] };
    const cases: [string, string, string[]][] = [
      ['{{name}}', 'A&lt;b&gt;', []],
      ['{{{name}}}', 'A&lt;b&gt;', []], // a raw placeholder is still escaped unless the path is a server-built one (RAW_OK)
      ['plain text', 'plain text', []],
      ['{{missing}}', '', ['missing']],
      ['{{#if name}}yes{{else}}no{{/if}}', 'yes', []],
      ['{{#if missing}}yes{{else}}no{{/if}}', 'no', []],
      ['{{#each items}}{{name}};{{else}}none{{/each}}', 'one;two;', []],
      ['{{#each empty}}x{{else}}none{{/each}}', 'none', []],
      ['{{#each items}}{{#if name}}({{name}}){{/if}}{{/each}}', '(one)(two)', []],
      ['{{else}}', '', []], // a stray else is dropped
      ['{{/each}}', '', []], // a stray close is dropped
      ['{{}}', '{{}}', []], // an empty tag is not a tag
      ['{{}}{{}}', '', ['}}{{']], // the lazy read crosses the first close
      ['{{{x}}', '', ['{x']], // a triple open with a double close reads as the placeholder `{x`
      ['{{{}}}', '}', ['{']], // the empty triple falls back to `{{{}}` + a literal `}`
      ['{{a\nb}}', '{{a\nb}}', []], // a tag never spans a line break
      ['{{a\nb}}x{{name}}', '{{a\nb}}xA&lt;b&gt;', []],
      ['{{#if}}x{{/if}}', 'x', ['#if']], // no space, no block: the placeholder `#if`
      ['{{#if }}{{/if}}', '', []], // the lazy read swallows `}}{{/if` as the block path (quirk, kept)
      ['{{#if name}}a{{/if\n}}', 'a', []], // a block tag's tail ([^}]*) does span a line break
      ['{{#if name}}a{{elsewhere}}b{{/if}}', 'a', []], // `else` needed no word boundary before either; truthy takes the first half
      ['{{unclosed', '{{unclosed', []],
      ['{{{{{{', '{{{{{{', []],
      ['x {{{name}}} y', 'x A&lt;b&gt; y', []],
    ];
    for (const [tpl, html, missing] of cases) {
      expect(renderForm(tpl, ctx), tpl).toEqual({ html, missing });
    }
  });

  it('renders unmatched-open input in linear time (was quadratic)', () => {
    for (const tpl of ['{{'.repeat(100000) + 'x'.repeat(200000), '{{{'.repeat(60000) + 'x'.repeat(200000)]) {
      const t0 = Date.now();
      renderForm(tpl, {});
      expect(Date.now() - t0).toBeLessThan(2000);
    }
  });

  it('renders an open name tag per line with a far-away close in linear time (hybrid scan)', () => {
    const tpl = '{{ a b\n'.repeat(320000) + '}}';
    const t0 = Date.now();
    expect(renderForm(tpl, {}).html).toBe(tpl);
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('renders open-line-break input with a far-away close in linear time (#3588 note)', () => {
    // Every `{{` fails at the line break right after it; the only `}}` sits at the very end, and
    // scanning for it from each `{{` was quadratic (80,000 repeats took ~238 ms).
    const tpl = '{{\n'.repeat(320000) + '}}'; // at 80,000 the old scan took ~238 ms; this is ~16x that work
    const t0 = Date.now();
    expect(renderForm(tpl, {})).toEqual({ html: tpl, missing: [] });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it('renders the 3 MB cap worst case (long lines, each opening a tag, one far close) fast, with the same output', () => {
    // 300-character lines are past the short manual window, so each used to search the whole tail for its close.
    for (const open of ['{{', '{{{', '{{#if ']) {
      const unit = open + 'a'.repeat(300) + '\n';
      const tpl = unit.repeat(Math.floor(3_000_000 / unit.length)) + '}}';
      const t0 = Date.now();
      const out = renderForm(tpl, {});
      expect(Date.now() - t0).toBeLessThan(500); // ~50 ms now, ~750 ms before the memo
      expect(out.html.length).toBeGreaterThan(2_900_000);
    }
  });

  it('keeps the output when a far close exists after many failed opens (memoised search)', () => {
    const line = '{{' + 'a'.repeat(300) + '\n';
    const tpl = line.repeat(50) + '{{name}}' + line.repeat(50) + '{{' + 'b'.repeat(300) + '}}';
    expect(renderForm(tpl, { name: 'N' })).toEqual({ html: line.repeat(50) + 'N' + line.repeat(50) + '', missing: ['b'.repeat(300)] });
  });
});
