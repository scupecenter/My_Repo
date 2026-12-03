import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Documents > Library: the condition rule is JSON in a plain longtext field (R3-1 library control). */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/documents/types' });

describe('Settings > Documents > Library', () => {
  it('edits the condition rule through the library longtext control and saves it with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const patches: { body: unknown }[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PATCH' && request.url.includes('/document-library/')) patches.push({ body: await request.clone().json() }); });
    page();
    await screen.findByTestId('page-document-library');
    await u.click(await screen.findByTestId('lib-edit-A3_CAA'));
    const dlg = await screen.findByTestId('doc-dialog');
    const rule = within(dlg).getByTestId('doc-rule');
    expect(rule).toHaveValue('{"is_yes":"site.custom.near_airport"}');
    fireEvent.change(rule, { target: { value: '{"eq": ["site.region", 3]}' } });
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit/i }));
    const reason = await screen.findByRole('textbox', { name: /reason/i });
    await u.type(reason, 'Region rule instead of airport');
    await u.click(screen.getByRole('button', { name: /save|confirm|submit/i }));
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]!.body).toMatchObject({ condition_rule: { eq: ['site.region', 3] } });
  });

  it('names the rule field when the JSON is broken, nothing is sent', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const patches: unknown[] = [];
    server.events.on('request:start', async ({ request }) => { if (request.method === 'PATCH' && request.url.includes('/document-library/')) patches.push(1); });
    page();
    await screen.findByTestId('page-document-library');
    await u.click(await screen.findByTestId('lib-edit-A3_CAA'));
    const dlg = await screen.findByTestId('doc-dialog');
    fireEvent.change(within(dlg).getByTestId('doc-rule'), { target: { value: '{broken' } });
    await u.click(within(dlg).getByRole('button', { name: /save|confirm|submit/i }));
    const reason = await screen.findByRole('textbox', { name: /reason/i });
    await u.type(reason, 'Try a broken rule');
    await u.click(screen.getByRole('button', { name: /save|confirm|submit/i }));
    expect(await screen.findByTestId('doc-err-condition_rule')).toBeInTheDocument();
    expect(patches).toHaveLength(0);
  });
});
