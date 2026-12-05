import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { siteIdOf, siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** B3 (0.15.731): a new record from a site page starts on that site and prefills the flagged columns from the site's latest record; editable, never saved by itself. */
const register = (key: string, q = '') => renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: `/registers/${key}${q}` });

describe('B3: prefill a new record from the context', () => {
  it('carries the site from the URL and prefills the flagged columns from the site\'s latest record, marked and editable', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const m = siteMeta(0);
    register('grid_power', `?record=new&site=${siteIdOf(0)}&site_code=${encodeURIComponent(m.code)}`);
    // the flagged column fills from the site's latest record and is marked prefilled
    await waitFor(() => expect(screen.getByTestId('reg-field-remark')).toHaveValue('Crew Bravo stable'));
    expect(screen.getByTestId('reg-prefilled-remark')).toBeInTheDocument();
    // a column that is not flagged stays empty even though the latest record has a value
    expect(screen.getByTestId('reg-field-survey_date')).toHaveValue('');
    expect(screen.queryByTestId('reg-prefilled-survey_date')).toBeNull();
    // the value is editable; editing drops the prefilled mark
    await u.clear(screen.getByTestId('reg-field-remark'));
    await u.type(screen.getByTestId('reg-field-remark'), 'Other note');
    expect(screen.queryByTestId('reg-prefilled-remark')).toBeNull();
    expect(screen.getByTestId('reg-field-remark')).toHaveValue('Other note');
  });

  it('a new record without a site in the URL does not prefill', async () => {
    await signIn('pm');
    register('grid_power', '?record=new');
    expect(await screen.findByTestId('reg-field-remark')).toHaveValue('');
  });
});
