import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { TaskDetail } from '@/api/types';
import { siteIdOf, taskIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

const SITE = siteIdOf(0), A1 = taskIdOf(0, 0);
const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

describe('Documents list: inline edit of the capture date (E5, 0974)', () => {
  it('edits the capture date in place with a reason, and marks it unknown with an empty value', async () => {
    await signIn('pm');
    const t0 = await api.get<TaskDetail>(`/tasks/${A1}`);
    const f = new FormData(); f.append('file', new File(['%PDF-1.4 body'], 'cap.pdf', { type: 'application/pdf' }));
    await api.post(`/tasks/${A1}/slots/${t0.slots[0]!.id}/files`, { body: f });
    const u = userEvent.setup();
    renderApp(<SiteAt />, { route: `/sites/${SITE}?tab=documents` });
    const opener = (await screen.findAllByTestId(/^doc-capture-.*-open$/))[0]!;
    const id = opener.getAttribute('data-testid')!.replace(/^doc-capture-/, '').replace(/-open$/, '');
    await u.click(opener);
    await u.type(screen.getByTestId(`doc-capture-${id}-input`), '2026-11-20');
    await u.click(screen.getByTestId(`doc-capture-${id}-save`));
    expect(await screen.findByTestId(`doc-capture-${id}-error`)).toBeInTheDocument(); // a reason is needed first
    await u.type(screen.getByTestId(`doc-capture-${id}-reason`), 'wrong EXIF date');
    await u.click(screen.getByTestId(`doc-capture-${id}-save`));
    await waitFor(() => expect(screen.getByTestId(`doc-capture-${id}-open`)).toHaveTextContent('2026-11-20'));
    await u.click(screen.getByTestId(`doc-capture-${id}-open`));
    await u.clear(screen.getByTestId(`doc-capture-${id}-input`));
    await u.type(screen.getByTestId(`doc-capture-${id}-reason`), 'not known');
    await u.click(screen.getByTestId(`doc-capture-${id}-save`));
    await waitFor(() => expect(screen.getByTestId(`doc-capture-${id}-open`)).toHaveTextContent('Unknown'));
  }, 20_000);
});
