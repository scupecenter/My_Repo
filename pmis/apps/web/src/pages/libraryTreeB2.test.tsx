import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { UI_TREE_SEED } from '@/api/uiTree';
import { server } from '@/mocks/server';
import { siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { App } from '@/App';

/** L-Tree batch 2 (spec docs/plans/specs/library-tree-view.md): the side tree on Library > Forms (stream > form) and on the
 *  site's Documents tab (document type > status); each gated by its switch of Settings > Screens > Interface. */

// a second approved form, one that belongs to the other stream (CW), so narrowing is provable
const PAC_FORM = {
  id: 'f0000000-0000-4000-8000-000000000002', kind: 'html', code: 'PACF', name_en: 'PAC form', name_ar: 'نموذج القبول', version: 1,
  doc_type_id: 'd0c00000-0000-4000-8000-000000000013', doc_code: 'B13_PAC', doc_name_en: 'CW PAC certificate (signed and scanned)', doc_name_ar: 'شهادة القبول الأولي CW PAC',
  trigger_task_code: null, trigger_task_name_en: null, trigger_task_name_ar: null, numbering_pattern: 'PACF-{YYYY}-{SEQ:4}', blank_form_file_id: null, owner: 'Admin', updated_at: '2026-01-01T00:00:00Z',
};
const SSR_FORM = { ...PAC_FORM, id: 'f0000000-0000-4000-8000-000000000001', code: 'SSR', name_en: 'Site survey report', name_ar: 'تقرير مسح الموقع', doc_type_id: 'd0c00000-0000-4000-8000-000000000002', doc_code: 'A2', doc_name_en: 'A2 TSSR', doc_name_ar: 'A2 تقرير مسح الموقع الفني', numbering_pattern: 'SSR-{YYYY}-{SEQ:4}' };
const twoForms = () => server.use(
  http.get(`${API_BASE}/library/forms`, () => HttpResponse.json({ items: [SSR_FORM, PAC_FORM], can_configure: false })),
  // the streams are the Archive groups; stub them so each seeded stream has one of the two forms
  http.get(`${API_BASE}/library/archive`, () => HttpResponse.json({ can_configure: false, groups: [
    { key: 'DESIGN_ACQ', name_en: 'Design & Acquisition', name_ar: 'التصميم والاستحواذ', cards: [{ doc_code: 'A2' }] },
    { key: 'CW', name_en: 'Civil Works', name_ar: 'الأعمال المدنية', cards: [{ doc_code: 'B13_PAC' }] },
  ] })),
);

describe('Library > Forms side tree', () => {
  it('lists stream > form with counts; a stream narrows to its forms, a form node picks the form, All clears', async () => {
    twoForms();
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<App />, { route: '/library/forms' });
    await screen.findByTestId('lib-form-SSR');
    await screen.findByTestId('lib-form-PACF');
    expect(await screen.findByTestId('forms-tree-node-g:DESIGN_ACQ')).toBeInTheDocument();
    expect(screen.getByTestId('forms-tree-node-g:CW')).toBeInTheDocument();
    expect(screen.getByTestId('forms-tree-count-g:DESIGN_ACQ')).toHaveTextContent('1');
    // a stream keeps only its own forms
    await u.click(screen.getByTestId('forms-tree-node-g:DESIGN_ACQ'));
    await waitFor(() => expect(screen.queryByTestId('lib-form-PACF')).toBeNull());
    expect(screen.getByTestId('lib-form-SSR')).toBeInTheDocument();
    // the other stream keeps only its form
    await u.click(screen.getByTestId('forms-tree-node-g:CW'));
    await waitFor(() => expect(screen.queryByTestId('lib-form-SSR')).toBeNull());
    expect(screen.getByTestId('lib-form-PACF')).toBeInTheDocument();
    // a form node selects the one form
    await u.click(screen.getByTestId('forms-tree-node-f:html:f0000000-0000-4000-8000-000000000001'));
    await waitFor(() => expect(screen.queryByTestId('lib-form-PACF')).toBeNull());
    expect(screen.getByTestId('lib-form-SSR')).toBeInTheDocument();
    expect(screen.getByTestId('lib-forms-count')).toHaveTextContent('1 of 2');
    // All clears both filters
    await u.click(screen.getByTestId('forms-tree-all'));
    await screen.findByTestId('lib-form-PACF');
    expect(screen.getByTestId('lib-form-SSR')).toBeInTheDocument();
    expect(screen.getByTestId('lib-forms-count')).toHaveTextContent('2');
  });

  it('stays hidden when the Forms switch of Settings > Screens is off', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({ sections: { ...UI_FEATURES_SEED, tree: { ...UI_TREE_SEED, forms: false } }, version: 0 })));
    renderApp(<App />, { route: '/library/forms' });
    await screen.findByTestId('lib-form-SSR');
    await waitFor(() => expect(screen.queryByTestId('forms-tree')).toBeNull());
  });
});

describe('Site Documents side tree', () => {
  it('lists document type > status with counts; a type narrows the list, All clears', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<App />, { route: `/sites/${siteMeta(3).id}?tab=documents` }); // a completed site: approved tasks carry files, so the list has several document types
    await screen.findByTestId('docs-table');
    const rowCount = () => screen.getByTestId('docs-table').querySelectorAll('[data-testid^="doc-row-"]').length;
    await waitFor(() => expect(rowCount()).toBeGreaterThan(0));
    const before = rowCount();
    const types = await screen.findAllByTestId(/^site-docs-tree-node-d:/);
    expect(types.length).toBeGreaterThan(0);
    const first = types[0]!.getAttribute('data-testid')!;
    const code = first.slice('site-docs-tree-node-d:'.length);
    await u.click(types[0]!);
    // every remaining row is that document type and the list is narrower
    await waitFor(() => expect(rowCount()).toBeLessThan(before));
    for (const row of [...screen.getByTestId('docs-table').querySelectorAll('[data-testid^="doc-row-"]')]) expect(row.textContent).toContain(code);
    // the status nodes sit under the type
    expect(screen.getAllByTestId(new RegExp(`^site-docs-tree-node-t:${code}:`)).length).toBeGreaterThan(0);
    await u.click(screen.getByTestId('site-docs-tree-all'));
    await waitFor(() => expect(rowCount()).toBe(before));
  });

  it('stays hidden when the Site documents switch of Settings > Screens is off', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({ sections: { ...UI_FEATURES_SEED, tree: { ...UI_TREE_SEED, site_documents: false } }, version: 0 })));
    renderApp(<App />, { route: `/sites/${siteMeta(0).id}?tab=documents` });
    await screen.findByTestId('docs-table');
    await waitFor(() => expect(screen.queryByTestId('site-docs-tree')).toBeNull());
  });
});
