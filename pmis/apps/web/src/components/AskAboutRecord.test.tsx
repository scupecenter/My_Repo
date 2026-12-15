import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { aiConfig } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { AskExperience } from './AskExperience';

/**
 * Save an AI answer as a report (contract 0.15.9589) inside the ONE Ask
 * experience (9940): the save button shows only in the AI mode read_write;
 * a saved answer offers the Markdown and CSV exports. The record entry
 * opens this same experience, so there is no parallel answer surface.
 */
async function ask(u: ReturnType<typeof userEvent.setup>) {
  const cur = await api.get<{ version: number }>('/settings/ask-features');
  await api.put('/settings/ask-features', { version: cur.version, body: { reason: 'Saved answer test', enabled: true } });
  renderApp(<AskExperience />);
  await u.type(await screen.findByTestId('ask-input'), 'digest please');
  await u.click(screen.getByTestId('ask-send'));
  await screen.findByTestId('ask-answer');
}

describe('Ask experience: save an answer as a report', () => {
  it('read_write mode: save the answer, see the saved line and the two export links', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    Object.assign(aiConfig(), { access: 'read_write', features: { ...aiConfig().features, ask: true } });
    await ask(u);
    await u.click(await screen.findByTestId('ask-save-report'));
    expect(await screen.findByTestId('ask-saved-report')).toBeInTheDocument();
    expect(screen.getByTestId('ask-export-md').getAttribute('href')).toMatch(/\/ai\/answers\/[^/]+\/export\?format=md$/);
    expect(screen.getByTestId('ask-export-csv').getAttribute('href')).toMatch(/format=csv$/);
    expect(screen.queryByTestId('ask-save-report')).not.toBeInTheDocument();
  });

  it('read mode: the answer shows but there is no save button', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    Object.assign(aiConfig(), { access: 'read', features: { ...aiConfig().features, ask: true } });
    await ask(u);
    await waitFor(() => expect(screen.queryByTestId('ask-save-report')).not.toBeInTheDocument());
  });
});
