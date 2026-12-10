import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { notificationTitle } from '@/lib/notificationTitle';
import type { Notification, NotificationGroup } from '@/api/types';
import { fmtDateTime } from '@/lib/time';
import { InboxRow, type RowTriage } from '@/components/InboxRow';

/** FT-11 (0.15.4257): the grouped inbox. One row per source record, grouped by date bucket of the latest item; a row expands to its notifications. */
const BUCKETS = ['today', 'yesterday', 'last_week', 'older'] as const;

const groupTestId = (key: string) => `inbox-group-${key.replace(/[^A-Za-z0-9-]/g, '-')}`;

export function InboxGroups({ groups, priorityKinds, markPending, onOpen, onMark, onSnooze, triage }: {
  groups: NotificationGroup[];
  priorityKinds: readonly string[];
  markPending: boolean;
  onOpen: (n: Notification) => void;
  onMark: (n: Notification, read: boolean) => void;
  onSnooze: (n: Notification, until: string | null) => void;
  triage?: RowTriage;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <div data-testid="inbox-grouped-list" className="space-y-4">
      {BUCKETS.map((bucket) => {
        const inBucket = groups.filter((g) => g.date_bucket === bucket);
        if (!inBucket.length) return null;
        return (
          <section key={bucket} data-testid={`inbox-bucket-${bucket}`}>
            <h2 className="mb-1 text-sm font-semibold text-mute">{t(`inbox.bucket_${bucket}`)}</h2>
            <ul className="card divide-y divide-line">
              {inBucket.map((g) => {
                const expanded = !!open[g.key];
                return (
                  <li key={g.key} data-testid={groupTestId(g.key)} data-count={g.count} className={g.unread_count > 0 ? 'bg-accentSoft/30' : ''}>
                    <button type="button" aria-expanded={expanded} data-testid={`${groupTestId(g.key)}-toggle`} onClick={() => setOpen((o) => ({ ...o, [g.key]: !o[g.key] }))} className="flex w-full flex-wrap items-start gap-3 p-3 text-start">
                      <span className="mt-1 text-mute" aria-hidden>{expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
                      <span className="min-w-60 flex-1">
                        <span className={`block ${g.unread_count > 0 ? 'font-semibold' : ''}`}>{notificationTitle(g.title, i18n.language, t)}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-mute">
                          <span className="chip bg-card2" data-testid={`${groupTestId(g.key)}-count`}>{t('inbox.group_count', { count: g.count })}</span>
                          {g.unread_count > 0 && <span className="chip bg-lateBg text-lateInk">{t('inbox.unread_n', { count: g.unread_count })}</span>}
                          <span>{fmtDateTime(g.latest_at, i18n.language)}</span>
                        </span>
                      </span>
                      <span className="text-xs text-mute">{t(expanded ? 'inbox.group_collapse' : 'inbox.group_expand', { count: g.count })}</span>
                    </button>
                    {expanded && (
                      <ul className="divide-y divide-line border-t border-line" data-testid={`${groupTestId(g.key)}-items`}>
                        {g.items.map((n) => (
                          <InboxRow key={n.id} n={n} priorityKinds={priorityKinds} markPending={markPending} onOpen={onOpen} onMark={onMark} onSnooze={onSnooze} triage={triage} />
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
