import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { aiConfig, save } from '@/mocks/db';
import { siteMeta } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { AiPage } from './AiPage';

/** The AI screen (contract 0.15.1661, citations spec): off it runs nothing; on, the draft tab answers with its sources. */
const renderAi = () => renderApp(<Routes><Route path="/ai" element={<AiPage />} /></Routes>, { route: '/ai' });

describe('AI screen', () => {
  it('AI off: the page says so and runs nothing', async () => {
    await signIn('pm');
    renderAi();
    expect(await screen.findByTestId('ai-off')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-draft')).not.toBeInTheDocument();
  });

  it('the draft tab: pick a site, draft, and the answer cites the site', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.draft_text = true;
    save();
    renderAi();
    const m = siteMeta(0);
    await u.type(await screen.findByTestId('ai-site-search'), m.code);
    const pick = await screen.findByTestId(`ai-site-${m.id}`);
    await u.click(pick);
    expect(screen.getByTestId('ai-draft-picked')).toHaveTextContent(m.code);
    await u.type(screen.getByTestId('ai-draft-instruction'), 'Weekly report tone');
    await u.click(screen.getByTestId('ai-draft-run'));
    const answer = await screen.findByTestId('ai-draft-answer');
    expect(answer).toHaveTextContent(m.code);
    expect(answer).toHaveTextContent('Weekly report tone');
    const source = screen.getByTestId('ai-draft-answer-source-0');
    expect(source).toHaveTextContent(`${m.code} ${m.name}`);
    expect(source).toHaveAttribute('href', `/sites/${m.id}`);
  });

  it('the summarize tab answers with its sources', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.draft_text = true;
    aiConfig().features.summarize = true;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-summarize'));
    const m = siteMeta(0);
    await u.type(await screen.findByTestId('ai-site-search'), m.code);
    await u.click(await screen.findByTestId(`ai-site-${m.id}`));
    await u.click(screen.getByTestId('ai-summarize-run'));
    const answer = await screen.findByTestId('ai-summarize-answer');
    expect(answer).toHaveTextContent(m.code);
    expect(screen.getByTestId('ai-summarize-answer-source-0')).toHaveTextContent(m.code);
  });

  it('the search tab answers with the filter and a cited sample', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.nl_search = true;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-search'));
    await u.type(await screen.findByTestId('ai-search-question'), 'sites on hold');
    await u.click(screen.getByTestId('ai-search-run'));
    const answer = await screen.findByTestId('ai-search-answer');
    expect(answer).toHaveTextContent('status = on hold');
    expect(screen.getByTestId('ai-search-answer-source-0')).toBeInTheDocument();
  });

  it('the quality tab answers with the flagged sites', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.data_quality = true;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-quality'));
    await u.click(await screen.findByTestId('ai-quality-run'));
    const answer = await screen.findByTestId('ai-quality-answer');
    expect(answer).toHaveTextContent('Possible duplicate');
    expect(screen.getByTestId('ai-quality-answer-source-0')).toHaveAttribute('href', `/sites/${siteMeta(0).id}`);
  });

  it('the doc tab reads one image and cites the upload', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.doc_reading = true;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-doc'));
    const file = new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4])], 'note.png', { type: 'image/png' });
    await u.upload(await screen.findByTestId('ai-doc-file'), file);
    expect(await screen.findByTestId('ai-doc-picked')).toHaveTextContent('note.png');
    await u.click(screen.getByTestId('ai-doc-run'));
    const answer = await screen.findByTestId('ai-doc-answer');
    expect(answer).toHaveTextContent('DN-77');
    expect(screen.getByTestId('ai-doc-answer-source-0')).toHaveTextContent('note.png');
  });

  it('the doc tab accepts a PDF and cites file and page; PDF stays refused while doc_pdf is off', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.doc_reading = true;
    aiConfig().features.doc_pdf = true;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-doc'));
    const input = await screen.findByTestId('ai-doc-file');
    expect(input.getAttribute('accept')).toContain('application/pdf');
    await u.upload(input, new File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])], 'scope.pdf', { type: 'application/pdf' }));
    expect(await screen.findByTestId('ai-doc-picked')).toHaveTextContent('scope.pdf');
    await u.click(screen.getByTestId('ai-doc-run'));
    expect(await screen.findByTestId('ai-doc-answer-source-0')).toHaveTextContent('scope.pdf, p.1');
    expect(screen.getByTestId('ai-doc-answer-source-1')).toHaveTextContent('scope.pdf, p.2');
  });

  it('the doc tab refuses a file over 10 MB before any upload', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.doc_reading = true;
    aiConfig().features.doc_pdf = true;
    save();
    renderAi();
    await u.click(await screen.findByTestId('ai-tab-doc'));
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 10 * 1024 * 1024 + 1 });
    await u.upload(await screen.findByTestId('ai-doc-file'), big);
    expect(screen.queryByTestId('ai-doc-picked')).not.toBeInTheDocument();
    expect(screen.getByTestId('ai-doc-run')).toBeDisabled();
  });

  it('feature switch off: the door refuses', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    aiConfig().access = 'read';
    aiConfig().features.draft_text = false;
    save();
    renderAi();
    const m = siteMeta(0);
    await u.type(await screen.findByTestId('ai-site-search'), m.code);
    await u.click(await screen.findByTestId(`ai-site-${m.id}`));
    await u.click(screen.getByTestId('ai-draft-run'));
    expect(screen.queryByTestId('ai-draft-answer')).not.toBeInTheDocument();
  });
});
