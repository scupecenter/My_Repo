import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PasteTemplates } from '@/components/PasteTemplates';
import type { PasteTemplate } from '@/api/pasteTemplates';

/** C5-16 (0.15.10563): save pasted name lists as templates, per person, per kind. */
const fixture = vi.hoisted(() => ({
  templates: [
    { id: '11111111-1111-1111-1111-111111111111', kind: 'site', name: 'Weekly sites', names: ['Alpha', 'Beta'], version: 0, updated_at: null },
    { id: '22222222-2222-2222-2222-222222222222', kind: 'user', name: 'People', names: ['Sam'], version: 0, updated_at: null },
  ] as PasteTemplate[],
  saved: null as { kind: string; name: string; names: string[] } | null,
  deleted: null as string | null,
  loaded: null as string[] | null,
}));
vi.mock('@/api/pasteTemplates', () => ({
  usePasteTemplates: () => ({ data: fixture.templates, isLoading: false, error: null }),
  useSavePasteTemplate: () => ({
    isPending: false,
    mutate: (v: { kind: string; name: string; names: string[] }, opts?: { onSuccess?: () => void }) => { fixture.saved = v; opts?.onSuccess?.(); },
  }),
  useDeletePasteTemplate: () => ({
    isPending: false,
    mutate: (id: string, opts?: { onSuccess?: () => void }) => { fixture.deleted = id; opts?.onSuccess?.(); },
  }),
}));

const panel = (names: string[]) =>
  renderApp(
    <Routes><Route path="/x" element={<PasteTemplates names={names} kind="site" onLoad={(ns) => { fixture.loaded = ns; }} />} /></Routes>,
    { route: '/x' },
  );

describe('C5-16: paste templates', () => {
  it('shows only this kind\'s templates, saves the preview list under a name, loads and deletes', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    panel(['Alpha', 'Beta']);
    const el = await screen.findByTestId('paste-templates');
    expect(el).toBeInTheDocument();
    expect(screen.getByTestId('paste-template-0')).toHaveTextContent('Weekly sites');
    expect(screen.queryByTestId('paste-template-1')).toBeNull(); // the 'user' template is another kind's
    await u.type(screen.getByTestId('paste-template-name'), 'Sites A');
    await u.click(screen.getByTestId('paste-template-save'));
    expect(fixture.saved).toEqual({ kind: 'site', name: 'Sites A', names: ['Alpha', 'Beta'] });
    await u.click(screen.getByTestId('paste-template-load-0'));
    expect(fixture.loaded).toEqual(['Alpha', 'Beta']);
    await u.click(screen.getByTestId('paste-template-delete-0'));
    expect(fixture.deleted).toBe('11111111-1111-1111-1111-111111111111');
  });
  it('refuses to save an empty preview', async () => {
    await signIn('pm');
    panel([]);
    expect(await screen.findByTestId('paste-template-save')).toBeDisabled();
  });
});
