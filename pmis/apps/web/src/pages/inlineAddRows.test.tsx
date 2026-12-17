import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { AsBuiltItems } from './AsBuiltItems';
import { Departments } from './Departments';

const asb = () => renderApp(<Routes><Route path="/as-built/items" element={<AsBuiltItems />} /></Routes>, { route: '/as-built/items' });
const dept = () => renderApp(<Routes><Route path="/d" element={<Departments />} /></Routes>, { route: '/d' });

describe('LI-7 inline add row at the table foot', () => {
  it('Departments: the foot row is marked for key C, needs a reason, and adds a department', async () => {
    await signIn('pm');
    dept();
    const u = userEvent.setup();
    const row = await screen.findByTestId('dept-add-row');
    expect(row).toHaveAttribute('data-row-add');
    await u.type(screen.getByTestId('dept-add-code'), 'qa_x');
    await u.type(screen.getByTestId('dept-add-name-en'), 'Quality X');
    await u.click(screen.getByTestId('dept-add-row-add'));
    expect(await screen.findByTestId('dept-add-row-error')).toBeInTheDocument(); // reason is mandatory
    expect(screen.queryByTestId('dept-row-QA_X')).not.toBeInTheDocument();
    await u.type(screen.getByTestId('dept-add-row-reason'), 'new team');
    await u.click(screen.getByTestId('dept-add-row-add'));
    expect(await screen.findByTestId('dept-row-QA_X')).toHaveTextContent('Quality X');
    await waitFor(() => expect(screen.getByTestId<HTMLInputElement>('dept-add-code').value).toBe(''));
  }, 15_000);

  it('Departments: a bad code keeps the row from sending', async () => {
    await signIn('pm');
    dept();
    const u = userEvent.setup();
    await screen.findByTestId('dept-add-row');
    await u.type(screen.getByTestId('dept-add-code'), 'q');
    await u.type(screen.getByTestId('dept-add-name-en'), 'One');
    await u.type(screen.getByTestId('dept-add-row-reason'), 'new team');
    await u.click(screen.getByTestId('dept-add-row-add'));
    expect(screen.queryByTestId('dept-row-Q')).not.toBeInTheDocument();
  });

  it('As-Built items: Enter in the foot row adds an item with its reason', async () => {
    await signIn('pm');
    asb();
    const u = userEvent.setup();
    await screen.findByTestId('asb-add-row');
    await u.type(screen.getByTestId('asb-add-code'), 'TE_INL');
    await u.selectOptions(screen.getByTestId('asb-add-section'), 'te');
    await u.type(screen.getByTestId('asb-add-name-en'), 'Inline item');
    await u.type(screen.getByTestId('asb-add-unit'), 'pcs');
    await u.type(screen.getByTestId('asb-add-row-reason'), 'new item{Enter}');
    expect(await screen.findByTestId('asb-item-TE_INL')).toBeInTheDocument();
  }, 15_000);
});
