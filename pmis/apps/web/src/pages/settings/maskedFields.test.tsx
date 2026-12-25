import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { db } from '@/mocks/db';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Masked fields (migration 1843): the sensitive fields ship on the list; an admin adds one and saves with a reason. */
const cfg = () => db().cfg as unknown as { maskedFields: { fields: { field: string; scope: string }[] } };
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/masking' });

describe('Settings, masked fields', () => {
  it('lists the seeded sensitive fields and saves an added field with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page();
    expect(await screen.findByTestId('page-masked-fields')).toBeInTheDocument();
    expect(screen.getByTestId('masking-field-0')).toHaveValue('national_id');
    const n = cfg().maskedFields.fields.length;

    await u.click(screen.getByTestId('masking-add'));
    await u.type(screen.getByTestId(`masking-field-${n}`), 'tax_id');
    await pickSelect(u, screen.getByTestId(`masking-scope-${n}`), 'feed');
    await u.click(screen.getByTestId('masking-save'));
    await api.post('/__mock/step-up');
    await u.type(await screen.findByTestId('masking-dialog-reason'), 'Tax id stays out of the feed');
    await u.click(screen.getByTestId('masking-dialog-submit'));

    await waitFor(() => expect(screen.queryByTestId('masking-dialog')).toBeNull());
    expect(cfg().maskedFields.fields.some((f) => f.field === "tax_id" && f.scope === "feed")).toBe(true);
  });
});
