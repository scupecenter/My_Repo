import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { StaffRegistry } from './StaffRegistry';

/** Staff registry admin: list and search, add a person, edit a row (all through the registry doors, with the step-up). */
const page = () => renderApp(<Routes><Route path="/admin/staff-registry" element={<StaffRegistry />} /></Routes>, { route: '/admin/staff-registry' });

describe('Staff registry admin', () => {
  it('lists the employees and the search narrows to the match', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('sreg-row-1001')).toBeInTheDocument();
    expect(screen.getByTestId('sreg-row-1102')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('sreg-q'), { target: { value: '1102' } });
    fireEvent.click(screen.getByTestId('sreg-search'));
    await waitFor(() => expect(screen.queryByTestId('sreg-row-1001')).toBeNull());
    expect(screen.getByTestId('sreg-row-1102')).toBeInTheDocument();
    expect(screen.getByTestId('sreg-count')).toHaveTextContent('1 employee');
  });

  it('adds an employee through the create door and lists the new row', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    page();
    fireEvent.click(await screen.findByTestId('sreg-add'));
    fireEvent.change(await screen.findByTestId('sreg-f-id'), { target: { value: '9099' } });
    fireEvent.change(screen.getByTestId('sreg-f-name-en'), { target: { value: 'Registry Test Nine' } });
    fireEvent.change(screen.getByTestId('sreg-f-name-ar'), { target: { value: 'اختبار السجل تسعة' } });
    fireEvent.change(screen.getByTestId('sreg-f-email'), { target: { value: 'registry.test.99@example.com' } });
    fireEvent.change(screen.getByTestId('sreg-f-phone'), { target: { value: '+218 91 234 5678' } });
    fireEvent.change(screen.getByTestId('sreg-f-position'), { target: { value: 'Site Engineer' } });
    fireEvent.change(screen.getByTestId('sreg-add-form-reason'), { target: { value: 'Hired for the coastal sites' } });
    fireEvent.click(screen.getByTestId('sreg-add-form-submit'));
    expect(await screen.findByTestId('sreg-row-9099')).toBeInTheDocument();
    expect(screen.getByTestId('sreg-row-9099')).toHaveTextContent('Site Engineer');
  });

  it('edits a row through the save door with its reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    page();
    fireEvent.click(await screen.findByTestId('sreg-edit-1103'));
    const pos = await screen.findByTestId('sreg-f-position');
    fireEvent.change(pos, { target: { value: 'Lead Auditor' } });
    fireEvent.change(screen.getByTestId('sreg-edit-form-reason'), { target: { value: 'Promotion to lead' } });
    fireEvent.click(screen.getByTestId('sreg-edit-form-submit'));
    await waitFor(() => expect(screen.getByTestId('sreg-row-1103')).toHaveTextContent('Lead Auditor'));
  });
});
