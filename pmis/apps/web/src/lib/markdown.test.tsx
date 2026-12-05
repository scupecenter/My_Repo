import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Markdown, parseBlocks, safeHref } from './markdown';

describe('Knowledge Base markdown (N-135)', () => {
  it('parses headings, paragraphs and lists', () => {
    expect(parseBlocks('# A\n\nline one\nline two\n\n- x\n- y\n\n1. p\n2. q')).toEqual([
      { t: 'h', level: 1, text: 'A' }, { t: 'p', text: 'line one line two' }, { t: 'ul', items: ['x', 'y'] }, { t: 'ol', items: ['p', 'q'] },
    ]);
  });
  it('allows only app paths and https links', () => {
    expect(safeHref('/sites')).toBe('app');
    expect(safeHref('https://example.com/a')).toBe('web');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('//evil.example')).toBeNull();
    expect(safeHref('http://example.com')).toBeNull();
  });
  it('never inserts raw HTML and drops an unsafe link target', () => {
    const { container } = render(<MemoryRouter><Markdown source={'<img src=x onerror=alert(1)> **bold** [bad](javascript:alert(1)) [ok](/sites)'} testid="md" /></MemoryRouter>);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('strong')?.textContent).toBe('bold');
    expect(screen.getByText('ok').closest('a')?.getAttribute('href')).toBe('/sites');
    expect(container.querySelectorAll('a')).toHaveLength(1);
    expect(screen.getByTestId('md').textContent).toContain('<img src=x');
  });
});
