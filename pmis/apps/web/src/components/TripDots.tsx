import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useEscalateTrip, useTripStatus, type TripKindStatus } from '@/api/fleet';
import type { UserPickerItem } from '@/api/types';
import { EvidenceDot } from './EvidenceDot';
import { FormDialog } from './FormDialog';
import { PeoplePicker } from './PeoplePicker';
import { useToast } from './Toast';
import { PlainInput } from '@/components/fieldTypeLibrary';

const KINDS = ['vehicle', 'advance', 'letter'] as const;

/**
 * The request status dots of one plan row (0.15.803): one dot per open request kind - green done, yellow waiting,
 * red late or blocked. The tooltip says what is still missing and who holds it. A red dot opens the escalation: the automatic message (the
 * request type, the site, what is missing, who holds it, how late) goes one level up per the matrix, the engineer may add a note and pick one
 * extra person. The dot is the standard EvidenceDot with a hint override - no second dot language.
 */
export function TripDots({ siteId, testid }: { siteId: string; testid?: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const status = useTripStatus(siteId);
  const escalate = useEscalateTrip();
  const [esc, setEsc] = useState<{ kind: (typeof KINDS)[number]; d: TripKindStatus } | null>(null);
  const [note, setNote] = useState('');
  const [extra, setExtra] = useState<UserPickerItem[]>([]);
  if (!status.data) return null;
  const dots = KINDS.map((k) => [k, status.data[k]] as const).filter((x): x is [(typeof KINDS)[number], TripKindStatus] => x[1] != null);
  const bl = status.data.blockers;
  const blocked = ([bl?.procurement ? 'procurement' : null, bl?.access ? 'access' : null].filter(Boolean)) as ('procurement' | 'access')[];
  if (dots.length === 0 && blocked.length === 0) return null;
  return (
    <span className="ms-1 inline-flex items-center gap-1 align-middle" data-testid={testid ?? 'trip-dots'}>
      {blocked.length > 0 && (
        <span className="cursor-help rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-800" data-testid={`${testid ?? 'trip-dots'}-blocked`}
          title={blocked.map((b) => t(`trip.blocked.${b}`)).join(' ')} aria-label={blocked.map((b) => t(`trip.blocked.${b}`)).join(' ')}>!</span>
      )}
      {dots.map(([kind, d]) => {
        const why = t(`trip.dot.${kind}.${d.state}`, { holder: d.holder ?? t(`trip.dot.holder_unknown`) });
        return (
          <span key={kind} className="inline-flex items-center">
            <EvidenceDot state={d.state} hint={why} testid={`${testid ?? 'trip-dots'}-${kind}`} />
            {d.state === 'red' && (
              <button type="button" className="ms-0.5 text-[10px] font-semibold text-lateInk underline" title={t('trip.escalate_hint')}
                aria-label={t('trip.escalate', { kind: t(`trip.dot.kind.${kind}`) })}
                data-testid={`${testid ?? 'trip-dots'}-escalate-${kind}`}
                onClick={() => { setEsc({ kind, d }); setNote(''); setExtra([]); }}>
                {t('trip.escalate_short')}
              </button>
            )}
          </span>
        );
      })}
      {esc && (
        <FormDialog open withReason={false} onClose={() => setEsc(null)} testid="trip-escalate-dialog" title={t('trip.escalate', { kind: t(`trip.dot.kind.${esc.kind}`) })}
          submitLabel={t('trip.escalate_short')} busy={escalate.isPending}
          onSubmit={() => escalate.mutate(
            { record_id: esc.d.record_id, note: note || undefined, recipient_user_id: extra[0]?.id },
            { onSuccess: (r) => { setEsc(null); toast(t('trip.escalated', { count: r.notified })); }, onError: () => toast(t('trip.escalate_failed'), 'err') },
          )}>
          <p className="text-sm text-mute" data-testid="trip-escalate-auto">{t(`trip.dot.${esc.kind}.red`, { holder: esc.d.holder ?? t('trip.dot.holder_unknown') })}</p>
          <label className="mt-2 block text-sm">
            <span className="mb-1 block font-semibold">{t('trip.escalate_note')}</span>
            <PlainInput type="longtext" code="trip-escalate-note" value={note} onChange={(nv) => setNote(nv)} extra={{ className: "input w-full", rows: 2, testid: "trip-escalate-note" }} />
          </label>
          <div className="mt-2">
            <span className="mb-1 block text-sm font-semibold">{t('trip.escalate_extra')}</span>
            <PeoplePicker value={extra} onChange={setExtra} single id="trip-escalate-extra" />
          </div>
        </FormDialog>
      )}
    </span>
  );
}
