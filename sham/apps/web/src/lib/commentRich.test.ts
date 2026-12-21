import { describe, expect, it } from 'vitest';
import { slashOptions, splitLinks, splitQuote } from './commentRich';

describe('commentRich', () => {
  it('offers the slash commands only while the box holds a lone slash word', () => {
    expect(slashOptions('/d').map((c) => c.cmd)).toEqual(['date', 'done']);
    expect(slashOptions('/')).toHaveLength(6);
    expect(slashOptions('hello /d')).toEqual([]);
    expect(slashOptions('/date now')).toEqual([]);
  });
  it('reads a leading quote line', () => {
    expect(splitQuote('> Sara: hi\nOn it')).toEqual({ quote: 'Sara: hi', rest: 'On it' });
    expect(splitQuote('plain').quote).toBeNull();
  });
  it('previews a link inside this workspace and leaves other sites as text', () => {
    const parts = splitLinks('see /sites/ABC-001 and https://other.example/sites/X and http://app.test/registers/permits', 'http://app.test');
    const links = parts.filter((p) => p.href);
    expect(links.map((l) => l.label)).toEqual(['Site · ABC-001', 'Register · permits']);
    expect(parts.map((p) => p.text).join('')).toContain('https://other.example/sites/X');
  });
});
