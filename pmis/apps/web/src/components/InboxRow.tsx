import * as Popover from '@radix-ui/react-popover';
import { AtSign, BellRing, Check, Clock3, ExternalLink, Eye, EyeOff, Flag, Info, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { notificationTitle } from '@/lib/notificationTitle';
import type { Notification } from '@/api/types';
import { fmtDateTime } from '@/lib/time';
import { tripoliToday } from '@/lib/today';
import { isPriority } from '@/lib/inboxPriority';
import { notificationTarget, snoozeDate } from '@/lib/x';
import { DateInput } from '@/components/DateInput';
import { Tip } from '@/components/Tip';


export function SnoozeMenu({ n, onPick }: { n: Notification; onPick: (until: string | null) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const today = tripoliToday();
  const pick = (until: string | null) => { setOpen(false); onPick(until); };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild><button type="button" className="btn px-2 py-1 text-xs" data-testid={`inbox-snooze-${n.id}`}><Clock3 size={14} aria-hidden />{t('inbox.snooze')}</button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} data-testid={`inbox-snooze-menu-${n.id}`} className="card z-50 w-56 space-y-1 p-2">
          {(['tomorrow', 'next_sunday', 'in_a_week'] as const).map((c) => (
            <button key={c} type="button" className="btn w-full justify-start" data-testid={`inbox-snooze-${c}-${n.id}`} onClick={() => pick(snoozeDate(c, today))}>{t(`inbox.snooze_${c}`)}</button>
          ))}
          <label className="block text-xs text-mute">{t('inbox.snooze_date')}
            <DateInput className="input mt-1" min={snoozeDate('tomorrow', today)} data-testid={`inbox-snooze-date-${n.id}`} value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <button type="button" className="btn w-full" data-testid={`inbox-snooze-pick-${n.id}`} disabled={!date || date < snoozeDate('tomorrow', today)} onClick={() => pick(date)}>{t('inbox.snooze_until_date')}</button>
          {n.snoozed_until && <button type="button" className="btn w-full" data-testid={`inbox-unsnooze-${n.id}`} onClick={() => pick(null)}>{t('inbox.unsnooze')}</button>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** One inbox row: the title, the kind and priority chips, the date, and the open / read / snooze actions. Shared by the flat list and the grouped view (FT-11). */
/** UX-2 triage on a row: the select box, the Done and Later buttons and the d / l / u keys. Optional, so a row without it is the plain FT-11 row. */
export type RowTriage = {
  picked: Set<string>;
  onFlip: (id: string) => void;
  onDone: (n: Notification) => void;
  onLater: (n: Notification) => void;
  onKey: (n: Notification) => (e: React.KeyboardEvent<HTMLLIElement>) => void;
  keys: boolean;
  later: string;
};

export function InboxRow({ n, priorityKinds, markPending, onOpen, onMark, onSnooze, triage }: {
  n: Notification;
  priorityKinds: readonly string[];
  markPending: boolean;
  onOpen: (n: Notification) => void;
  onMark: (n: Notification, read: boolean) => void;
  onSnooze: (n: Notification, until: string | null) => void;
  triage?: RowTriage;
}) {
  const { t, i18n } = useTranslation();
  return (
    <li {...(triage ? { 'data-kbrow': true, tabIndex: -1, onKeyDown: triage.onKey(n) } : {})} data-testid={`inbox-item-${n.id}`} data-read={n.read_at ? 'true' : 'false'} data-kind={n.kind} className={`flex flex-wrap items-start gap-3 p-3 ${n.read_at ? '' : 'bg-accentSoft/30'}`}>
      {triage && <input type="checkbox" className="mt-1" aria-label={t('inbox.select_one')} data-testid={`inbox-check-${n.id}`} checked={triage.picked.has(n.id)} onChange={() => triage.onFlip(n.id)} />}
      <span className="mt-1 text-mute" aria-hidden>{n.kind === 'mention' ? <AtSign size={16} /> : n.kind === 'followed_change' ? <BellRing size={16} /> : <Info size={16} />}</span>
      <div className="min-w-60 flex-1">
        <button type="button" className={`text-start ${n.read_at ? '' : 'font-semibold'}`} data-testid={`inbox-open-${n.id}`} onClick={() => onOpen(n)}>{notificationTitle(n.title, i18n.language, t)}</button>
        {n.body && <p className="text-sm text-mute">{n.body}</p>}
        <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-mute">
          {isPriority(n.kind, priorityKinds) && <span className="chip bg-lateBg text-lateInk" data-testid={`inbox-priority-${n.id}`}><Flag size={12} aria-hidden />{t('inbox.priority')}</span>}
          <span className="chip bg-card2">{t(`inbox.kind_${n.kind}`, { defaultValue: n.kind })}</span>
          <span>{fmtDateTime(n.created_at, i18n.language)}</span>
          {n.snoozed_until && <span className="chip bg-waitBg text-waitInk" data-testid={`inbox-snoozed-chip-${n.id}`}>{t('inbox.snoozed_until', { date: fmtDateTime(n.snoozed_until, i18n.language) })}</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {triage && !n.read_at && <Tip text={triage.keys ? `${t('inbox.done_tip')} (D)` : t('inbox.done_tip')}><button type="button" className="btn px-2 py-1 text-xs" data-testid={`inbox-done-${n.id}`} aria-label={t('inbox.done')} onClick={() => triage.onDone(n)}><Check size={14} aria-hidden />{t('inbox.done')}</button></Tip>}
        {triage && <Tip text={triage.keys ? `${t(`inbox.later_tip_${triage.later}`)} (L)` : t(`inbox.later_tip_${triage.later}`)}><button type="button" className="btn px-2 py-1 text-xs" data-testid={`inbox-later-${n.id}`} aria-label={t('inbox.later')} onClick={() => triage.onLater(n)}><Clock3 size={14} aria-hidden />{t('inbox.later')}</button></Tip>}
        {notificationTarget(n) && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`inbox-go-${n.id}`} onClick={() => onOpen(n)}><ExternalLink size={14} aria-hidden />{t('inbox.open')}</button>}
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={`inbox-toggle-${n.id}`} disabled={markPending} onClick={() => onMark(n, !n.read_at)}>
          {n.read_at ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}{t(n.read_at ? 'inbox.mark_unread' : 'inbox.mark_read')}
        </button>
        <SnoozeMenu n={n} onPick={(until) => onSnooze(n, until)} />
      </div>
    </li>
  );
}
