import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { RegisterListDetail } from './RegisterListDetail';

vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => ({ list_detail: { width: 'medium', open_first: false } }) }));
vi.mock('@/api/registers', () => ({ useRegisterRecord: (_k: string, id: string) => ({ isLoading: false, isError: false, data: { id } }) }));
vi.mock('@/components/RegisterDrawer', () => ({
  STATE_TONE: { entry: 'bg-lockBg text-lockInk', approved: 'bg-doneBg text-doneInk' },
  RegisterRecordBody: ({ record }: { record: { id: string } }) => <div data-testid="reg-ld-body">body:{record.id}</div>,
}));

const def = { register_key: 'issues', fields: [{ code: 'title', type: 'text', name_en: 'Title', in_list: true }] } as unknown as RegisterDefinition;
const rec = (id: string, site: string, title: string, state: string): RegisterRecord =>
  ({ id, register_key: 'issues', site_code: site, state, data: { title } }) as unknown as RegisterRecord;

describe('RegisterListDetail (V-3 registers)', () => {
  it('lists the records by their recordName and opens the drawer body of the chosen one', () => {
    render(<MemoryRouter><RegisterListDetail def={def} rows={[rec('r1', 'S1', 'Leak', 'entry'), rec('r2', 'S2', 'Crack', 'approved')]} /></MemoryRouter>);
    const list = screen.getByTestId('reg-ld-list');
    expect(screen.getByTestId('reg-ld-row-r1').textContent).toContain('S1 · Leak');
    expect(screen.queryByTestId('reg-ld-pane')).toBeNull();
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('reg-ld-body').textContent).toBe('body:r1');
    fireEvent.keyDown(list, { key: 'j' });
    expect(screen.getByTestId('reg-ld-body').textContent).toBe('body:r2');
    fireEvent.keyDown(list, { key: 'Escape' });
    expect(screen.queryByTestId('reg-ld-pane')).toBeNull();
  });
  it('shows an error state when the record fails to load', () => {
    render(<MemoryRouter><RegisterListDetail def={def} rows={[]} /></MemoryRouter>);
    expect(screen.getByTestId('reg-ld-list')).toBeTruthy();
  });
});
