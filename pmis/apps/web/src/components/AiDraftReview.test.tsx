import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { AiDraftDiffTable } from './AiDraftReview';

describe('AiDraftDiffTable', () => {
  it('shows before struck through and after proposed, field by field', async () => {
    renderApp(
      <AiDraftDiffTable rows={[
        { field: 'title', before: 'Survey site 6', after: 'Survey site 7' },
        { field: 'owner', before: null, after: 'eng-1' },
      ]} />,
    );
    expect(await screen.findByTestId('ai-draft-diff')).toBeInTheDocument();
    expect(screen.getByTestId('ai-draft-diff-title')).toHaveTextContent('Survey site 6');
    expect(screen.getByTestId('ai-draft-diff-title')).toHaveTextContent('Survey site 7');
    expect(screen.getByTestId('ai-draft-diff-owner')).toHaveTextContent('eng-1');
  });

  it('names an empty diff plainly', async () => {
    renderApp(<AiDraftDiffTable rows={[]} />);
    expect(await screen.findByTestId('ai-draft-diff-empty')).toBeInTheDocument();
  });
});
