import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { DocumentEnginePage } from './DocumentEngine';

/** FR-16: the import wizard on the Document & template engine screen. */
const T = 30_000;

describe('Document engine import wizard (FR-16)', () => {
  it('analyses a file, edits the mapping, shows fixes and unmatched values, and downloads the cleaned file', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(
      <Routes><Route path="/data-hub/document-engine" element={<DocumentEnginePage />} /></Routes>,
      { route: '/data-hub/document-engine' },
    );
    expect(await screen.findByTestId('document-engine-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('de-wizard-settings')).toHaveTextContent('72%');
    await u.selectOptions(screen.getByTestId('de-wizard-template'), 'TPL-RISKS');
    const file = new File(['x'], 'risks.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    await u.upload(screen.getByTestId('de-wizard-file'), file);
    await u.click(screen.getByTestId('de-wizard-analyse'));
    expect(await screen.findByTestId('de-wizard-result')).toBeInTheDocument();
    expect(screen.getByTestId('de-wizard-mapping')).toHaveTextContent('Site Code');
    expect(screen.getByTestId('de-wizard-unused')).toHaveTextContent('Notes');
    expect(screen.getByTestId('de-wizard-fixes')).toHaveTextContent('23/12/2026');
    expect(screen.getByTestId('de-wizard-unmatched')).toHaveTextContent('Tripoli');
    // Editing the mapping re-analyses with the person's choice.
    await u.selectOptions(screen.getByTestId('de-wizard-map-region'), '3');
    await waitFor(() => expect(screen.getByTestId('de-wizard-map-region')).toHaveValue('3'));
    // Choosing fix kinds: whitespace off, date stays on.
    await u.click(screen.getByTestId('de-wizard-fix-whitespace'));
    expect(screen.getByTestId('de-wizard-fix-whitespace')).not.toBeChecked();
    expect(screen.getByTestId('de-wizard-fix-date')).toBeChecked();
    await u.click(screen.getByTestId('de-wizard-download'));
    await waitFor(() => expect(screen.queryByTestId('de-wizard-file-error')).not.toBeInTheDocument());
  }, T);
});
