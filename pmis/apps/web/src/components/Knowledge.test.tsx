import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { KnowledgeLessons } from './Knowledge';

/** Knowledge base (0.15.8603, FT2-16): the lessons as a library with search, categories, paging and the lessons of one site. */
describe('knowledge base', () => {
  it('lists the lessons with the recommendation, the category counts and the total', async () => {
    await signIn('pm');
    renderApp(<KnowledgeLessons />);
    expect(await screen.findByTestId('kb-lesson-00000000-0000-4000-8000-0000000000b1')).toHaveTextContent('Add the permit to the pre-pour list.');
    expect(screen.getByTestId('kb-total')).toHaveTextContent('3 lessons');
    expect(screen.getByTestId('kb-cat-Safety')).toHaveTextContent('1');
    expect(screen.getByTestId('kb-add')).toHaveAttribute('href', '/registers/lessons_learned');
  });

  it('loads the next page', async () => {
    await signIn('pm');
    renderApp(<KnowledgeLessons />);
    fireEvent.click(await screen.findByTestId('kb-more'));
    expect(await screen.findByTestId('kb-lesson-00000000-0000-4000-8000-0000000000b3')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('kb-more')).toBeNull());
  });

  it('narrows by category and by text, and says so when nothing matches', async () => {
    await signIn('pm');
    renderApp(<KnowledgeLessons />);
    fireEvent.click(await screen.findByTestId('kb-cat-Design'));
    await waitFor(() => expect(screen.queryByTestId('kb-lesson-00000000-0000-4000-8000-0000000000b1')).toBeNull());
    expect(screen.getByTestId('kb-lesson-00000000-0000-4000-8000-0000000000b3')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('kb-search'), { target: { value: 'zzzz' } });
    expect(await screen.findByTestId('kb-empty')).toBeInTheDocument();
  });

  it('shows only the lessons of one site', async () => {
    await signIn('pm');
    renderApp(<KnowledgeLessons siteId="00000000-0000-4000-8000-000000000001" />);
    expect(await screen.findByTestId('kb-total')).toHaveTextContent('2 lessons');
    expect(screen.queryByTestId('kb-lesson-00000000-0000-4000-8000-0000000000b2')).toBeNull();
  });
});
