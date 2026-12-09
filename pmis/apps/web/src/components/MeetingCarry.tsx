import { useTranslation } from 'react-i18next';
import { useCarryMeetingActions, useMeetingCarriedTo, useMeetingCarryOver } from '@/api/meetingCarry';
import type { RegisterRecord } from '@/api/types';
import { registerErrorMessage } from '@/lib/registerErrors';
import { useToast } from './Toast';

/** Item 29 (contract 0.15.1487): "Carry open actions" on a meeting in entry, shown only while the Settings option is on and the person may edit. Idempotent on the server. */
export function MeetingCarry({ record, canEdit }: { record: RegisterRecord; canEdit: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const opt = useMeetingCarryOver();
  const carry = useCarryMeetingActions();
  const to = useMeetingCarriedTo(record.id);
  const items = to.data?.items ?? [];
  const button = opt.data?.enabled && canEdit && record.state === 'entry';
  if (!button && items.length === 0) return null;
  return (
    <>
    {items.length > 0 && (
      <section className="rounded-md border border-line p-3 text-sm" data-testid="reg-carried-to" aria-label={t('meetingCarry.carried_to')} title={t('meetingCarry.carried_to_hint')}>
        <p className="font-medium">{t('meetingCarry.carried_to', { count: items.length })}</p>
        <ul className="mt-1 list-disc ps-5">{items.map((i) => <li key={`${i.record_id}-${i.action_id}`}>{[i.title, i.meeting_date].filter(Boolean).join(' · ') || i.record_id}</li>)}</ul>
      </section>
    )}
    {button && <section className="rounded-md border border-line p-3 text-sm" data-testid="reg-carry" aria-label={t('meetingCarry.title')}>
      <button type="button" className="btn" data-testid="reg-carry-btn" disabled={carry.isPending} title={t('meetingCarry.hint')}
        onClick={() => carry.mutate(record.id, { onSuccess: (r) => toast(t('meetingCarry.done', { count: r.carried })) })}>{t('meetingCarry.title')}</button>
      {carry.isError && <p role="alert" className="mt-1 text-lateInk" data-testid="reg-carry-error">{registerErrorMessage(t, carry.error)}</p>}
    </section>}
    </>
  );
}
