import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ResponsiveTable } from './ResponsiveTable';

describe('ResponsiveTable', () => {
  it('labels each cell with its column name, skips spanning cells and keeps the table inside a scroll box', () => {
    render(
      <ResponsiveTable data-testid="t" className="w-full">
        <thead><tr><th>Name</th><th>Value</th></tr></thead>
        <tbody>
          <tr><td data-testid="a">x</td><td data-testid="b">1</td></tr>
          <tr><td data-testid="c" colSpan={2}>wide</td></tr>
        </tbody>
      </ResponsiveTable>,
    );
    const t = screen.getByTestId('t');
    expect(t).toHaveClass('tbl-cards');
    expect(t.parentElement).toHaveClass('overflow-x-auto');
    expect(screen.getByTestId('a')).toHaveAttribute('data-label', 'Name');
    expect(screen.getByTestId('b')).toHaveAttribute('data-label', 'Value');
    expect(screen.getByTestId('c')).not.toHaveAttribute('data-label');
  });
  it('a table without a header row only scrolls', () => {
    render(<ResponsiveTable data-testid="t"><tbody><tr><td>x</td></tr></tbody></ResponsiveTable>);
    expect(screen.getByTestId('t')).not.toHaveClass('tbl-cards');
  });
});
