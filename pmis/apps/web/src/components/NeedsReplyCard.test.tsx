import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { NeedsReplyCard } from './NeedsReplyCard';

let rows: unknown[] = [];
vi.mock('@/api/x', () => ({ useCommentsNeedingReply: () => ({ data: rows }) }));

const item = (id: string, over: object) => ({ comment_id: id, body: 'please check', author: { display_name: 'Sam' }, task_id: null, site_id: null, register_key: null, entity_id: null, ...over });

describe('R2-11 NeedsReplyCard', () => {
  it('shows nothing when no mention waits for a reply', () => {
    rows = [];
    render(<MemoryRouter><NeedsReplyCard /></MemoryRouter>);
    expect(screen.queryByTestId('needs-reply-card')).toBeNull();
  });
  it('lists waiting comments with a link to the task or the register record', () => {
    rows = [item('c1', { task_id: 't1', site_id: 's1' }), item('c2', { register_key: 'rfi', entity_id: 'r9' })];
    render(<MemoryRouter><NeedsReplyCard /></MemoryRouter>);
    expect(screen.getByTestId('needs-reply-count')).toHaveTextContent('2');
    expect(screen.getByTestId('needs-reply-c1').querySelector('a')).toHaveAttribute('href', '/sites/s1?task=t1');
    expect(screen.getByTestId('needs-reply-c2').querySelector('a')).toHaveAttribute('href', '/registers/rfi?record=r9');
  });
});
