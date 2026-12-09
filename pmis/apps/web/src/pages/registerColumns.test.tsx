import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RegisterColumnsScreen } from '@/api/types';
import { resetRegisterColumns } from '@/mocks/handlers.registerColumns';
import { renderApp, signIn } from '@/test/utils';
import { RegisterColumns } from './settings/RegisterColumns';

/**
 * Contract 0.15.13: the admin screen of the columns of a register (Settings > Register columns), as the mock of admin_reg_field_save / admin_reg_field_delete
 * decides it: required reason, step-up for the delete, protected columns, hard delete against deactivation.
 */
const stepUpDone = () => api.post('/__mock/step-up');
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const page = () => renderApp(<Routes><Route path="/admin/settings/registers/columns" element={<RegisterColumns />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol' });
const screenOf = () => api.get<RegisterColumnsScreen>('/registers/gecol/fields');

beforeEach(() => resetRegisterColumns());

describe('register columns (0.15.13): the rules of the doors', () => {
  it('lets only the System Admin read and write', async () => {
    await signIn('engineer');
    expect(await errCode(screenOf())).toBe('403:action_forbidden');
  });

  it('adds a column with or without a reason, rejects a taken code, and keeps a list column tied to a catalogue', async () => {
    await signIn('pm');
    // 0.15.9553: the reason of an add is optional
    await api.post('/registers/gecol/fields', { body: { code: 'site_note', label_en: 'Site note', field_type: 'text' } });
    expect((await screenOf()).fields.some((f) => f.code === 'site_note')).toBe(true);
    await api.post('/registers/gecol/fields', { body: { code: 'meter_ref', label_en: 'Meter no.', field_type: 'text', reason: 'Track the meter' } });
    expect((await screenOf()).fields.some((f) => f.code === 'meter_ref')).toBe(true);
    expect(await errCode(api.post('/registers/gecol/fields', { body: { code: 'meter_ref', label_en: 'Again', field_type: 'text', reason: 'Track the meter' } }))).toBe('409:duplicate');
    expect(await errCode(api.post('/registers/gecol/fields', { body: { code: 'phase', label_en: 'Phase', field_type: 'list', reason: 'Track the phase' } }))).toBe('422:validation_failed');
  });

  it('refuses to delete or retype a protected column, and needs the step-up for a delete', async () => {
    await signIn('pm');
    const scr = await screenOf();
    expect(scr.fields.find((f) => f.code === 'pr_no')?.is_system).toBe(true);
    expect(await errCode(api.del('/registers/gecol/fields/pr_no', { body: { reason: 'Clean up the register' } }))).toBe('409:system_field');
    await api.post('/registers/gecol/fields', { body: { code: 'meter_ref', label_en: 'Meter no.', field_type: 'text', reason: 'Track the meter' } });
    expect(await errCode(api.del('/registers/gecol/fields/meter_ref', { body: { reason: 'Not needed any more' } }))).toBe('401:step_up_required');
    await stepUpDone();
    await api.del('/registers/gecol/fields/meter_ref', { body: { reason: 'Not needed any more' } });
    expect((await screenOf()).fields.some((f) => f.code === 'meter_ref')).toBe(false);
  });

  it('deactivates instead of deleting when a record held a value, and reactivates', async () => {
    await signIn('pm'); await stepUpDone();
    const used = (await screenOf()).fields.find((f) => f.code === 'request_date');
    expect(used?.usage?.records_with_value).toBeGreaterThan(0);
    expect(await api.del<{ mode: string }>('/registers/gecol/fields/request_date', { body: { reason: 'Retire the old date' } })).toMatchObject({ mode: 'deactivated' });
    expect((await screenOf()).fields.find((f) => f.code === 'request_date')?.is_active).toBe(false);
    await api.patch('/registers/gecol/fields/request_date', { body: { is_active: true, reason: 'Needed again' } });
    expect((await screenOf()).fields.find((f) => f.code === 'request_date')?.is_active).toBe(true);
  });

  it('keeps sections empty-only for delete and renames the register', async () => {
    await signIn('pm');
    const made = await api.post<{ id: string }>('/registers/gecol/sections', { body: { name_en: 'Site data', reason: 'Group the columns' } });
    await api.patch('/registers/gecol/fields/pr_no', { body: { section: 'Site data', reason: 'Group the columns' } });
    expect(await errCode(api.del(`/registers/gecol/sections/${made.id}`, { body: { reason: 'Not needed any more' } }))).toBe('409:section_not_empty');
    await api.patch('/registers/gecol/fields/pr_no', { body: { section: null, reason: 'Group the columns' } });
    await api.del(`/registers/gecol/sections/${made.id}`, { body: { reason: 'Not needed any more' } });
    await api.patch('/registers/gecol', { body: { name_en: 'GECOL supply', reason: 'Clearer name' } });
    expect((await screenOf()).register.name_en).toBe('GECOL supply');
  });
});

describe('register columns (0.15.9553): the reason rules and the Form and Import flags', () => {
  it('lets a rename go without a reason and keeps the reason for every other change', async () => {
    await signIn('pm');
    await api.patch('/registers/gecol/fields/request_date', { body: { label_en: 'Asked on' } });
    expect((await screenOf()).fields.find((f) => f.code === 'request_date')?.label_en).toBe('Asked on');
    expect(await errCode(api.patch('/registers/gecol/fields/request_date', { body: { in_list: false } }))).toBe('422:validation_failed');
    expect(await errCode(api.patch('/registers/gecol/fields/request_date', { body: { in_form: false } }))).toBe('422:validation_failed');
    await api.patch('/registers/gecol/fields/request_date', { body: { in_form: false, in_import: false, reason: 'Entered by the import only' } });
    const f = (await screenOf()).fields.find((x) => x.code === 'request_date');
    expect(f?.in_form).toBe(false);
    expect(f?.in_import).toBe(false);
  });

  it('keeps the reason for an add with a new list, and stores the Form and Import flags of an add', async () => {
    await signIn('pm');
    expect(await errCode(api.post('/registers/gecol/fields', { body: { code: 'phase', label_en: 'Phase', field_type: 'list', new_list: { name_en: 'Phase', values: [{ label_en: 'One' }] } } }))).toBe('422:validation_failed');
    await api.post('/registers/gecol/fields', { body: { code: 'office_note', label_en: 'Office note', field_type: 'text', in_form: false, in_import: false } });
    const f = (await screenOf()).fields.find((x) => x.code === 'office_note');
    expect(f?.in_form).toBe(false);
    expect(f?.in_import).toBe(false);
  });
});

describe('Settings > Register columns', () => {
  it('lists the columns, marks the protected ones, and shows what a delete does before it is confirmed', async () => {
    await signIn('pm'); await stepUpDone();
    const u = userEvent.setup();
    page();
    const table = await screen.findByTestId('regcols-table');
    expect(await within(table).findByTestId('regcols-protected-pr_no')).toBeInTheDocument();
    expect(screen.getByTestId('regcols-delete-pr_no')).toBeDisabled();
    await u.click(screen.getByTestId('regcols-delete-request_date'));
    expect(await screen.findByTestId('column-delete-mode')).toHaveTextContent(/deactivat/i);
    await u.type(screen.getByTestId('column-delete-reason'), 'Retire the old date');
    await u.click(screen.getByTestId('column-delete-submit'));
    await waitFor(() => expect(screen.getByTestId('regcols-reactivate-request_date')).toBeInTheDocument());
  });
});

describe('register columns (0.15.9553): the tick matrix and the quick add', () => {
  it('shows the six ticks of the matrix in the full add dialog', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('regcols-table');
    await u.click(screen.getByTestId('regcols-add'));
    const dlg = await screen.findByTestId('column-dialog');
    for (const k of ['in_list', 'in_filter', 'in_form', 'in_import', 'in_template', 'in_export'])
      expect(within(dlg).getByTestId(`col-${k}`)).toBeInTheDocument();
    await u.click(within(dlg).getByRole('button', { name: /cancel/i }));
    await waitFor(() => expect(screen.queryByTestId('column-dialog')).not.toBeInTheDocument());
  });

  it('quick-adds a column without a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('regcols-table');
    await u.click(screen.getByTestId('regcols-quick-add'));
    const q = await screen.findByTestId('column-dialog');
    expect(within(q).getByTestId('col-quick-types')).toBeInTheDocument();
    await u.type(within(q).getByTestId('col-label-en'), 'Crew size');
    await u.click(within(q).getByTestId('col-quick-type-number'));
    await u.click(within(q).getByTestId('column-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('column-dialog')).not.toBeInTheDocument());
    const f = (await screenOf()).fields.find((x) => x.code === 'crew_size');
    expect(f?.type).toBe('number');
  });

  it('quick-adds a list column from pasted values and keeps the reason for the new list', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('regcols-table');
    await u.click(screen.getByTestId('regcols-quick-add'));
    const q = await screen.findByTestId('column-dialog');
    await u.type(within(q).getByTestId('col-label-en'), 'Phase');
    await u.click(within(q).getByTestId('col-quick-type-list'));
    await u.type(within(q).getByTestId('col-list-values'), 'One{enter}Two');
    await u.click(within(q).getByTestId('column-dialog-submit'));
    expect(await within(q).findByTestId('column-dialog-reason-error')).toBeInTheDocument();
    await u.type(within(q).getByTestId('column-dialog-reason'), 'Track the phase');
    await u.click(within(q).getByTestId('column-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('column-dialog')).not.toBeInTheDocument());
    const f = (await screenOf()).fields.find((x) => x.code === 'phase');
    expect(f?.type).toBe('list');
    expect(f?.list_catalogue).toBe('NewList');
  });
});

describe('register columns page: drag and drop, add before and after', () => {
  it('drops a column on another to reorder, and opens the add dialog placed before a column', async () => {
    await signIn('pm');
    page();
    const rows = async () => (await screen.findAllByTestId(/^regcols-row-/)).map((r) => r.getAttribute('data-testid')!.replace('regcols-row-', ''));
    const before = await rows();
    expect(before.length).toBeGreaterThan(2);
    const [first, second] = before as [string, string];
    const dt = { setData: () => undefined, getData: () => '' };
    const { fireEvent } = await import('@testing-library/react');
    expect(screen.getByTestId(`regcols-row-${first}`)).not.toHaveAttribute('draggable');
    fireEvent.dragStart(screen.getByTestId(`regcols-grip-${first}`), { dataTransfer: dt });
    fireEvent.dragOver(screen.getByTestId(`regcols-row-${second}`), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId(`regcols-row-${second}`), { dataTransfer: dt });
    await waitFor(async () => expect((await rows()).slice(0, 2)).toEqual([second, first]));
    const u = userEvent.setup();
    await u.click(screen.getByTestId(`regcols-before-${second}`));
    expect(await screen.findByTestId('column-dialog')).toBeInTheDocument();
    expect(within(screen.getByTestId('column-dialog')).getByTestId('col-code')).toBeInTheDocument();
    expect(within(screen.getByTestId('column-dialog')).getByTestId('column-add-impact')).toHaveTextContent(/new version of the register template/i);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();   // in the page, not a modal
  });
});

describe('register columns page: the Hide button', () => {
  it('hides a column from every place it is listed with one click and shows it again; the column stays active', async () => {
    await signIn('pm');
    page();
    const rows = await screen.findAllByTestId(/^regcols-row-/);
    const code = rows[0]!.getAttribute('data-testid')!.replace('regcols-row-', '');
    const u = userEvent.setup();
    await u.click(screen.getByTestId(`regcols-hide-${code}`));
    expect(await screen.findByTestId(`regcols-hidden-${code}`)).toBeInTheDocument();
    expect(screen.getByTestId(`regcols-delete-${code}`)).toBeInTheDocument();          // still active: nothing was deleted or deactivated
    await u.click(screen.getByTestId(`regcols-hide-${code}`));
    await waitFor(() => expect(screen.queryByTestId(`regcols-hidden-${code}`)).not.toBeInTheDocument());
  });
});

describe('register columns: edit in place next to the pencil', () => {
  it('asks for the reason, then saves a new name in the row and keeps the pencil', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    const row = (await screen.findAllByTestId(/^regcols-row-/))[0]!;
    const code = row.getAttribute('data-testid')!.replace('regcols-row-', '');
    expect(screen.getByTestId(`regcols-edit-${code}`)).toBeInTheDocument();
    await u.click(screen.getByTestId(`regcols-cell-name-${code}`));
    const input = screen.getByTestId(`regcols-cell-name-${code}-input`);
    await u.clear(input);
    await u.type(input, 'Renamed inline{Enter}');
    expect(await screen.findByTestId(`regcols-cell-name-${code}-err`)).toBeInTheDocument();
    await u.type(screen.getByTestId('regcols-inline-reason'), 'Owner asked');
    await u.click(screen.getByTestId(`regcols-cell-name-${code}-input`));
    await u.keyboard('{Enter}');
    expect(await screen.findByText('Renamed inline')).toBeInTheDocument();
  });
});

describe('register columns (0.15.103): the default value of a column', () => {
  it('is admin only, is set from the column list, reaches the form defaults and can be cleared', async () => {
    await signIn('engineer');
    expect(await errCode(api.put('/registers/gecol/fields/remark/default', { body: { value: 'x', reason: 'Prefill the remark' } }))).toBe('403:action_forbidden');
    await signIn('pm');
    const u = userEvent.setup();
    page();
    await u.click(await screen.findByTestId('regcols-default-edit-remark'));
    const dlg = await screen.findByTestId('column-default');
    await u.type(within(dlg).getByTestId('reg-field-remark'), 'Checked on site');
    await u.type(within(dlg).getByTestId('column-default-reason'), 'Owner asked for a prefill');
    await u.click(within(dlg).getByTestId('column-default-submit'));
    await waitFor(() => expect(screen.getByTestId('regcols-default-remark')).toHaveTextContent('Checked on site'));
    const { columnDefaults } = await import('@/lib/registerForms');
    const { REGISTER_DEFS } = await import('@/mocks/registersData');
    expect(columnDefaults(REGISTER_DEFS.find((d) => d.register_key === 'gecol'))).toEqual({ remark: 'Checked on site' });
    await api.put('/registers/gecol/fields/remark/default', { body: { value: null, reason: 'Not needed any more' } });
    expect(columnDefaults(REGISTER_DEFS.find((d) => d.register_key === 'gecol'))).toEqual({});
  });
});

describe('register columns (8005, C3-19): the duplicate warning of a text column', () => {
  it('is admin only and text only, is seeded on for the numbers of B2, and is switched from the column list and served to the form', async () => {
    await signIn('engineer');
    expect(await errCode(api.put('/registers/gecol/fields/remark/warn-duplicates', { body: { enabled: true, reason: 'Warn on duplicates' } }))).toBe('403:action_forbidden');
    await signIn('pm');
    const scr = await screenOf();
    expect(scr.fields.find((f) => f.code === 'pr_no')?.warn_duplicates).toBe(true);
    expect(scr.fields.find((f) => f.code === 'meter_no')?.warn_duplicates).toBe(true);
    expect(scr.fields.find((f) => f.code === 'remark')?.warn_duplicates ?? false).toBe(false);
    const dateCol = scr.fields.find((f) => f.type === 'date');
    expect(await errCode(api.put(`/registers/gecol/fields/${dateCol?.code}/warn-duplicates`, { body: { enabled: true, reason: 'Warn on duplicates' } }))).toBe('422:validation_failed');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('regcols-dupwarn-pr_no')).toHaveTextContent('On');
    expect(screen.queryByTestId(`regcols-dupwarn-edit-${dateCol?.code}`)).toBeNull();
    await u.click(await screen.findByTestId('regcols-dupwarn-edit-remark'));
    const dlg = await screen.findByTestId('column-dupwarn');
    await u.type(within(dlg).getByTestId('column-dupwarn-reason'), 'Remarks must not repeat');
    await u.click(within(dlg).getByTestId('column-dupwarn-submit'));
    await waitFor(() => expect(screen.getByTestId('regcols-dupwarn-remark')).toHaveTextContent('On'));
    const { REGISTER_DEFS } = await import('@/mocks/registersData');
    expect((REGISTER_DEFS.find((d) => d.register_key === 'gecol')?.fields.find((f) => f.code === 'remark') as { warn_duplicates?: boolean }).warn_duplicates).toBe(true);
    expect((await api.get<{ count: number }>('/registers/gecol/duplicate-check', { query: { field: 'remark', value: 'zzz-none' } })).count).toBe(0);
    await api.put('/registers/gecol/fields/remark/warn-duplicates', { body: { enabled: false, reason: 'Not needed any more' } });
    expect(await errCode(api.get('/registers/gecol/duplicate-check', { query: { field: 'remark', value: 'x' } }))).toBe('422:validation_failed');
  });
});
