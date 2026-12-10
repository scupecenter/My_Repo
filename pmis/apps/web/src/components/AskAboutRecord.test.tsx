import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { aiConfig } from '@/mocks/db';
import { renderApp, signIn } from '@/test/utils';
import { AskAboutRecordButton } from './AskAboutRecord';

/** Save an AI answer as a report (contract 0.15.9589): the button shows only in the AI mode read_write; a saved answer offers the Markdown and CSV exports. */
const ID = '11111111-1111-4111-8111-111111111111';

async function ask(u: ReturnType<typeof userEvent.setup>) {
  await u.click(await screen.findByTestId('ai-ask-company-open'));
  await u.type(screen.getByTestId('ai-ask-company-question'), 'Who is this?');
  await u.click(screen.getByTestId('ai-ask-company-run'));
  await screen.findByTestId('ai-ask-company-answer');
}

describe('Ask about this record: save as report', () => {
  it('read_write mode: save the answer, see the saved line and the two export links', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    Object.assign(aiConfig(), { access: 'read_write', features: { ...aiConfig().features, ask: true } });
    renderApp(<AskAboutRecordButton kind="company" id={ID} />);
    await ask(u);
    await u.click(await screen.findByTestId('ai-ask-company-save'));
    expect(await screen.findByTestId('ai-ask-company-saved')).toBeInTheDocument();
    expect(screen.getByTestId('ai-ask-company-export-md').getAttribute('href')).toMatch(/\/ai\/answers\/[^/]+\/export\?format=md$/);
    expect(screen.getByTestId('ai-ask-company-export-csv').getAttribute('href')).toMatch(/format=csv$/);
    expect(screen.queryByTestId('ai-ask-company-save')).not.toBeInTheDocument();
  });

  it('read mode: the answer shows but there is no save button', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    Object.assign(aiConfig(), { access: 'read', features: { ...aiConfig().features, ask: true } });
    renderApp(<AskAboutRecordButton kind="company" id={ID} />);
    await ask(u);
    await waitFor(() => expect(screen.queryByTestId('ai-ask-company-save')).not.toBeInTheDocument());
  });
});
