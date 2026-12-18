import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { API_BASE } from '@/api/client';
import type { TaskRegisterField } from '@/api/types';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { TaskRegisterFields } from './TaskRegisterFields';

const SITE_ID = '10000000-0000-4000-8000-000000000001';
const RECORD_ID = '20000000-0000-4000-8000-000000000002';
const NEW_RECORD_ID = '20000000-0000-4000-8000-000000000003';

function field(overrides: Partial<TaskRegisterField> = {}): TaskRegisterField {
  return {
    code: 'pr_no',
    label_en: 'PR number',
    label_ar: 'رقم طلب الشراء',
    type: 'text',
    value: 'PR-100',
    editable: true,
    edit_via: 'patch',
    source: {
      register_key: 'procurement',
      record_type: 'pr',
      site_id: SITE_ID,
      record_id: RECORD_ID,
      record_state: 'entry',
      record_version: 7,
      field: 'data.pr_no',
    },
    ...overrides,
  };
}

function registerCatalogue() {
  server.use(http.get(`${API_BASE}/registers`, () => HttpResponse.json({
    items: [{ register_key: 'procurement', name_en: 'Procurement', name_ar: 'المشتريات' }],
  })));
}

function record(id = RECORD_ID, version = 8) {
  return {
    id,
    register_key: 'procurement',
    record_type: 'pr',
    site_id: SITE_ID,
    state: 'entry',
    version,
    data: {},
    allowed_actions: [],
  };
}

describe('TaskRegisterFields', () => {
  it('renders nothing when the task has no register fields', () => {
    renderApp(<TaskRegisterFields fields={[]} siteId={SITE_ID} />);
    expect(screen.queryByTestId('task-register-fields')).not.toBeInTheDocument();
  });

  it('shows source, formatted values, and read-only state without an edit action', async () => {
    await signIn('pm');
    registerCatalogue();
    renderApp(<TaskRegisterFields siteId={SITE_ID} fields={[
      field({
        code: 'status',
        label_en: 'Status',
        type: 'list',
        value: 'ordered',
        editable: false,
        edit_via: 'none',
        options: [{ value: 'ordered', label_en: 'Ordered' }],
        source: { ...field().source, field: 'data.status' },
      }),
      field({
        code: 'received',
        label_en: 'Received',
        type: 'yes_no',
        value: true,
        editable: false,
        edit_via: 'none',
        source: { ...field().source, record_id: null, record_version: null, field: 'data.received' },
      }),
    ]} />);

    expect(await screen.findByTestId('task-register-fields')).toHaveAccessibleName('Register fields');
    expect(screen.getByTestId('regfield-status-value')).toHaveTextContent('Ordered');
    expect(screen.getByTestId('regfield-status-source')).toHaveAttribute('href', `/registers/procurement?record=${RECORD_ID}`);
    await waitFor(() => expect(screen.getByTestId('regfield-status-source')).toHaveTextContent('from Procurement'));
    expect(screen.getByTestId('regfield-status-readonly')).toHaveTextContent('Read-only here');
    expect(screen.queryByTestId('regfield-status-edit')).not.toBeInTheDocument();
    expect(screen.getByTestId('regfield-received-value')).toHaveTextContent('Yes');
    expect(screen.getByTestId('regfield-received-source').tagName).toBe('SPAN');
  });

  it('patches an entry record with its version and refreshes the site tasks', async () => {
    await signIn('pm');
    registerCatalogue();
    let body: unknown;
    let ifMatch: string | null = null;
    server.use(http.patch(`${API_BASE}/registers/procurement/records/${RECORD_ID}`, async ({ request }) => {
      body = await request.json();
      ifMatch = request.headers.get('if-match');
      return HttpResponse.json(record());
    }));
    const { qc } = renderApp(<TaskRegisterFields fields={[field()]} siteId={SITE_ID} />);
    const invalidate = vi.spyOn(qc, 'invalidateQueries');

    await userEvent.click(screen.getByTestId('regfield-pr_no-edit'));
    const input = screen.getByTestId('regfield-pr_no-input');
    await userEvent.clear(input);
    await userEvent.type(input, 'PR-101');
    await userEvent.click(screen.getByTestId('regfield-pr_no-save'));

    expect(await screen.findByText('Saved in the register')).toBeInTheDocument();
    expect(body).toEqual({ data: { pr_no: 'PR-101' } });
    expect(ifMatch).toBe('"7"');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['site-tasks', SITE_ID] });
    expect(screen.queryByTestId('regfield-pr_no-input')).not.toBeInTheDocument();
  });

  it('creates the source record when none exists and sends an empty number as null', async () => {
    await signIn('pm');
    registerCatalogue();
    let body: unknown;
    server.use(http.post(`${API_BASE}/registers/procurement/records`, async ({ request }) => {
      body = await request.json();
      return HttpResponse.json(record(NEW_RECORD_ID, 1), { status: 201 });
    }));
    renderApp(<TaskRegisterFields siteId={SITE_ID} fields={[field({
      code: 'quantity',
      label_en: 'Quantity',
      type: 'number',
      value: 4,
      edit_via: 'create',
      source: { ...field().source, record_id: null, record_state: null, record_version: null, field: 'data.quantity' },
    })]} />);

    await userEvent.click(screen.getByTestId('regfield-quantity-edit'));
    await userEvent.clear(screen.getByTestId('regfield-quantity-input'));
    await userEvent.click(screen.getByTestId('regfield-quantity-save'));

    expect(await screen.findByText('Saved in the register')).toBeInTheDocument();
    expect(body).toEqual({ site_id: SITE_ID, record_type: 'pr', data: { quantity: null } });
  });

  it('creates a new version before patching an approved record', async () => {
    await signIn('pm');
    registerCatalogue();
    const calls: string[] = [];
    let patchBody: unknown;
    let patchIfMatch: string | null = null;
    server.use(
      http.post(`${API_BASE}/registers/procurement/records/${RECORD_ID}/versions`, ({ request }) => {
        calls.push('version');
        expect(request.headers.get('if-match')).toBe('"7"');
        return HttpResponse.json(record(NEW_RECORD_ID, 1), { status: 201 });
      }),
      http.patch(`${API_BASE}/registers/procurement/records/${NEW_RECORD_ID}`, async ({ request }) => {
        calls.push('patch');
        patchBody = await request.json();
        patchIfMatch = request.headers.get('if-match');
        return HttpResponse.json(record(NEW_RECORD_ID, 2));
      }),
    );
    renderApp(<TaskRegisterFields siteId={SITE_ID} fields={[field({
      edit_via: 'new_version',
      source: { ...field().source, record_state: 'approved' },
    })]} />);

    expect(screen.getByText('Saving creates a new version')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('regfield-pr_no-edit'));
    const input = screen.getByTestId('regfield-pr_no-input');
    await userEvent.clear(input);
    await userEvent.type(input, 'PR-102');
    await userEvent.click(screen.getByTestId('regfield-pr_no-save'));

    expect(await screen.findByText('Saved in the register')).toBeInTheDocument();
    expect(calls).toEqual(['version', 'patch']);
    expect(patchBody).toEqual({ data: { pr_no: 'PR-102' } });
    expect(patchIfMatch).toBe('"1"');
  });

  it('cancel restores the shown value and a refused save stays editable with an error', async () => {
    await signIn('pm');
    registerCatalogue();
    server.use(http.patch(`${API_BASE}/registers/procurement/records/${RECORD_ID}`, () => HttpResponse.json(
      { type: 'about:blank', title: 'Validation failed', status: 422, code: 'validation_failed', errors: [{ path: '/data/pr_no', code: 'invalid' }] },
      { status: 422 },
    )));
    renderApp(<TaskRegisterFields fields={[field()]} siteId={SITE_ID} />);

    await userEvent.click(screen.getByTestId('regfield-pr_no-edit'));
    await userEvent.clear(screen.getByTestId('regfield-pr_no-input'));
    await userEvent.type(screen.getByTestId('regfield-pr_no-input'), 'PR-draft');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('regfield-pr_no-value')).toHaveTextContent('PR-100');

    await userEvent.click(screen.getByTestId('regfield-pr_no-edit'));
    await userEvent.click(screen.getByTestId('regfield-pr_no-save'));
    expect(await screen.findByText('Some fields need fixing. They are marked in the form.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('regfield-pr_no-save')).toBeEnabled());
    expect(screen.getByTestId('regfield-pr_no-input')).toHaveValue('PR-100');
  });
});
