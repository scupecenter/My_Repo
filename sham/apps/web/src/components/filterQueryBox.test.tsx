import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { FilterField, FilterTree } from '@/api/views';
import { renderApp, signIn } from '@/test/utils';
import { FilterTreeEditor } from './FilterBuilder';

/** FT-31: the filter written as one line of text, read into the AND/OR tree, and the tree written back as text. */
const FIELDS = [
  { key: 'state', label_en: 'Status', label_ar: null, type: 'enum', operators: ['is', 'is_not', 'in'], options: [{ value: 'open', label_en: 'Open', label_ar: null }, { value: 'closed', label_en: 'Closed', label_ar: null }] },
  { key: 'site_code', label_en: 'Site code', label_ar: null, type: 'text', operators: ['contains', 'is'] },
] as unknown as FilterField[];

function Host({ onTree }: { onTree: (t: FilterTree) => void }) {
  const [tree, setTree] = useState<FilterTree>({ op: 'and', items: [{ field: 'state', operator: 'is', value: 'closed' }] });
  return <FilterTreeEditor tree={tree} fields={FIELDS} onChange={(t) => { setTree(t); onTree(t); }} />;
}

describe('FilterTreeEditor: query text', () => {
  it('writes the current filter as text, applies a typed query to the tree and says where a bad one goes wrong', async () => {
    await signIn('pm');
    let last: FilterTree | null = null;
    renderApp(<Host onTree={(t) => { last = t; }} />);
    fireEvent.click(await screen.findByTestId('fq-fill'));
    expect((screen.getByTestId('fq-text') as HTMLTextAreaElement).value).toBe('state = closed');
    fireEvent.change(screen.getByTestId('fq-text'), { target: { value: 'Status is Open AND (Site code contains RY OR Site code contains AB)' } });
    fireEvent.click(screen.getByTestId('fq-apply'));
    expect(last).toEqual({ op: 'and', items: [
      { field: 'state', operator: 'is', value: 'open' },
      { op: 'or', items: [{ field: 'site_code', operator: 'contains', value: 'RY' }, { field: 'site_code', operator: 'contains', value: 'AB' }] },
    ] });
    expect(screen.queryByTestId('fq-error')).toBeNull();
    fireEvent.change(screen.getByTestId('fq-text'), { target: { value: 'Nothing = 1' } });
    fireEvent.click(screen.getByTestId('fq-apply'));
    expect(screen.getByTestId('fq-error')).toHaveTextContent('No filter field called "Nothing" at character 1');
  });
});
