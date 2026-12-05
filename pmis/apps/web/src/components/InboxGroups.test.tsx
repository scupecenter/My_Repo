import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import type { Notification, NotificationGroup } from '@/api/types';
import { InboxGroups } from './InboxGroups';

const TASK = '11111111-1111-4111-8111-111111111111';
const n = (id: string, title: string, at: string, read = false): Notification => ({
  id, kind: 'task_assigned', title, body: null, entity_type: 'task', entity_id: TASK, type_code: null,
  link: `/tasks/${TASK}`, created_at: at, read_at: read ? at : null, snoozed_until: null,
});
const now = new Date().toISOString();
const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
const groups: NotificationGroup[] = [
  { key: TASK, entity_type: 'task', entity_id: TASK, link: `/tasks/${TASK}`, title: 'second on the task', count: 2, unread_count: 2, latest_at: now, date_bucket: 'today', items: [n('n2', 'second on the task', now), n('n1', 'first on the task', now)] },
  { key: 'personal', entity_type: null, entity_id: null, link: null, title: 'a system notice', count: 1, unread_count: 0, latest_at: old, date_bucket: 'older', items: [{ id: 'n3', kind: 'system', title: 'a system notice', body: null, entity_type: null, entity_id: null, type_code: null, link: null, created_at: old, read_at: old, snoozed_until: null }] },
];

const show = (g = groups) => renderApp(
  <InboxGroups groups={g} priorityKinds={[]} markPending={false} onOpen={vi.fn()} onMark={vi.fn()} onSnooze={vi.fn()} />,
);

describe('InboxGroups (FT-11, 0.15.4254)', () => {
  it('shows one row per group with its count, under the bucket heading of its latest item', () => {
    show();
    expect(screen.getByTestId('inbox-bucket-today')).toBeTruthy();
    expect(screen.getByTestId('inbox-bucket-older')).toBeTruthy();
    expect(screen.queryByTestId('inbox-bucket-yesterday')).toBeNull();
    expect(screen.getByTestId(`inbox-group-${TASK}-count`)).toHaveTextContent('2 notifications');
    expect(screen.getByTestId('inbox-group-personal-count')).toHaveTextContent('1 notifications');
  });

  it('keeps the members hidden until the group is expanded, then shows them with the row actions', async () => {
    const u = userEvent.setup();
    show();
    expect(screen.queryByTestId('inbox-item-n1')).toBeNull();
    await u.click(screen.getByTestId(`inbox-group-${TASK}-toggle`));
    expect(screen.getByTestId('inbox-item-n1')).toBeTruthy();
    expect(screen.getByTestId('inbox-item-n2')).toBeTruthy();
    expect(screen.getByTestId('inbox-open-n1')).toBeTruthy();
    expect(screen.getByTestId('inbox-toggle-n1')).toBeTruthy();
    expect(screen.getByTestId('inbox-snooze-n1')).toBeTruthy();
    await u.click(screen.getByTestId(`inbox-group-${TASK}-toggle`));
    expect(screen.queryByTestId('inbox-item-n1')).toBeNull();
  });
});
