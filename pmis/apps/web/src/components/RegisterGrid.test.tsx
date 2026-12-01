import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderApp } from '@/test/utils';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

const rec = (id: string, docs?: RegisterRecord['docs']) => ({ id, state: 'draft', docs }) as unknown as RegisterRecord;

describe('RegisterGrid evidence dot', () => {
  it('draws a dot only for the records that need documents, beside the row number', () => {
    renderApp(<RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={[rec('r1', { state: 'red', need: 2, approved: 0, pending: 0, missing: 2, rejected: 0, expired: 0 }), rec('r2')]} cell={() => 'x'} onOpen={() => {}} />);
    expect(screen.getByTestId('register-grid-dot-r1')).toHaveAttribute('data-state', 'red');
    expect(screen.queryByTestId('register-grid-dot-r2')).toBeNull();
  });
});

describe('RegisterGrid paste (R3-4)', () => {
  it('a copied range pasted into an open cell editor is previewed, then saved cell by cell', async () => {
    const saved: string[] = [];
    const rows = [rec('r1'), rec('r2')];
    const val: Record<string, string> = { r1: 'a', r2: 'b' };
    renderApp(
      <RegisterGrid columns={[{ id: 'f:x', label: 'X' }]} rows={rows}
        cell={(_c, r) => <input data-testid={`in-${r.id}`} defaultValue={val[r.id]} />} text={(_c, r) => val[r.id]!} onOpen={() => {}}
        paste={(_c, r) => ({ edit: { input: 'text', initial: val[r.id]! }, save: (v) => { saved.push(`${r.id}=${String(v)}`); } })} />,
    );
    fireEvent.paste(await screen.findByTestId('in-r1'), { clipboardData: { getData: () => 'p\nq' } });
    expect(await screen.findByTestId('register-grid-paste-preview')).toBeInTheDocument();
    expect(saved).toEqual([]);
    await userEvent.click(screen.getByTestId('register-grid-paste-apply'));
    await waitFor(() => expect(saved).toEqual(['r1=p', 'r2=q']));
  });
});
