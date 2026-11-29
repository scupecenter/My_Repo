import { describe, expect, it } from 'vitest';
import { buildTitle, DEFAULT_PRODUCT_NAME, pageNameOf } from './pageTitle';

describe('buildTitle', () => {
  it('is the page name then the product name', () => {
    expect(buildTitle('My Work', 'Acme Delivery')).toBe('My Work | Acme Delivery');
  });
  it('is the product name alone when the page has no name or repeats it', () => {
    expect(buildTitle('', 'Acme Delivery')).toBe('Acme Delivery');
    expect(buildTitle(null, 'Acme Delivery')).toBe('Acme Delivery');
    expect(buildTitle('Acme Delivery', 'Acme Delivery')).toBe('Acme Delivery');
  });
  it('collapses white space and falls back to the default product name', () => {
    expect(buildTitle('  Site \n  list ', '  ')).toBe(`Site list | ${DEFAULT_PRODUCT_NAME}`);
  });
});

describe('pageNameOf', () => {
  it('reads the first h1 of the main area, else its first h2', () => {
    document.body.innerHTML = '<nav><h2>Menu</h2></nav><main id="main-content"><h2>Second</h2><h1>Approvals</h1></main>';
    expect(pageNameOf(document)).toBe('Approvals');
    document.body.innerHTML = '<nav><h1>Shell</h1></nav><main id="main-content"><h2>Inbox</h2></main>';
    expect(pageNameOf(document)).toBe('Inbox');
    document.body.innerHTML = '<main id="main-content"><p>no heading</p></main>';
    expect(pageNameOf(document)).toBe('');
  });
});
