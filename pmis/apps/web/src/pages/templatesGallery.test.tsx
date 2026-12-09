import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';
import { TemplatesPage } from './Templates';

const Routed = () => (
  <Routes>
    <Route path="/templates" element={<TemplatesPage />} />
    <Route path="/registers/:key" element={<RegisterPage />} />
  </Routes>
);

describe('Template gallery (FT-40, 0.15.8074)', () => {
  it('the admin adds a starter, the gallery shows it, and Use opens a new record filled with its values', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/templates' });
    const u = userEvent.setup();
    await screen.findByTestId('tpl-tabs');
    await u.click(screen.getByTestId('tpl-tab-gallery'));
    expect(await screen.findByTestId('tpl-gallery-empty')).toBeInTheDocument();
    await u.click(screen.getByTestId('tpl-gallery-add'));
    await u.type(screen.getByTestId('tg-code'), 'meeting_weekly');
    await u.selectOptions(screen.getByTestId('tg-register'), 'meetings');
    await u.type(screen.getByTestId('tg-title-en'), 'Weekly coordination');
    await u.type(screen.getByTestId('tg-title-ar'), 'تنسيق أسبوعي');
    fireEvent.change(screen.getByTestId('tg-data'), { target: { value: '{"title": "Discuss the open actions"}' } });
    await u.type(screen.getByTestId('tg-reason'), 'FT-40 starter set');
    await u.click(screen.getByTestId('tg-save'));
    expect(await screen.findByTestId('tpl-gallery-meeting_weekly')).toBeInTheDocument();
    await u.click(screen.getByTestId('tpl-gallery-use-meeting_weekly'));
    const desc = await screen.findByTestId('reg-field-title', undefined, { timeout: 15000 });
    await waitFor(() => expect(desc).toHaveValue('Discuss the open actions'), { timeout: 10000 });
  }, 30000);

  it('a non-admin reads the enabled entries only, with no editing; a hidden starter stays with the admin', async () => {
    await signIn('pm');
    const g = await api.get<{ version: number }>('/record-templates/gallery');
    await api.put('/record-templates/gallery', {
      body: { entries: [
        { code: 'pr_outsourced', title_en: 'Outsourced PR', title_ar: 'طلب شراء خارجي', desc_en: '', desc_ar: '', register_key: 'procurement', record_type: 'pr', data: { scope: 'CW', delivery: 'Outsourced' }, enabled: true },
        { code: 'hidden_one', title_en: 'Hidden', title_ar: 'مخفي', desc_en: '', desc_ar: '', register_key: 'procurement', record_type: null, data: {}, enabled: false },
      ], reason: 'seed two starters' }, headers: { 'If-Match': `"${g.version}"` },
    });
    await signIn('reviewer');
    renderApp(<Routed />, { route: '/templates' });
    await screen.findByTestId('tpl-tabs');
    const u = userEvent.setup();
    await u.click(screen.getByTestId('tpl-tab-gallery'));
    expect(await screen.findByTestId('tpl-gallery-pr_outsourced')).toBeInTheDocument();
    expect(screen.queryByTestId('tpl-gallery-hidden_one')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tpl-gallery-add')).not.toBeInTheDocument();
    expect(screen.queryByTestId('tpl-gallery-edit-pr_outsourced')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('tpl-gallery-use-pr_outsourced'));
    expect(await screen.findByTestId('start-from-select')).toBeInTheDocument();
  });
});
