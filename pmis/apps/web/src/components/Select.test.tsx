import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Select } from './Select';

describe('Select', () => {
  it('draws one select element and passes props through', () => {
    render(<Select aria-label="x" defaultValue="b" disabled><option value="a">A</option><option value="b">B</option></Select>);
    const el = screen.getByLabelText('x') as HTMLSelectElement;
    expect(el.tagName).toBe('SELECT');
    expect(el.value).toBe('b');
    expect(el.disabled).toBe(true);
  });
});
