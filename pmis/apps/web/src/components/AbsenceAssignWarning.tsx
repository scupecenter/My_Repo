import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAbsenceAssignWarnings } from '@/api/availability';

/** TRG-PROP-5 (0.15.4120): the advisory absence warning of a proposed assignment (task, daily plan row, booking). Never blocks; quiet when the switch is off or the absence may not be read. */
export function AbsenceAssignWarning({ userId, from, to, testid }: { userId: string | null | undefined; from?: string | null; to?: string | null; testid: string }) {
  const { t } = useTranslation();
  const warnings = useAbsenceAssignWarnings(userId, from, to);
  if (!warnings.length) return null;
  return (
    <div role="status" data-testid={testid} className="rounded-md border border-warn/40 bg-warn/10 p-2 text-sm">
      <p className="flex items-center gap-1 font-semibold"><AlertTriangle size={14} aria-hidden />{t('absenceAssign.title')}</p>
      <ul className="list-disc ps-5">{warnings.map((w, i) => <li key={i}>{w.message}</li>)}</ul>
      <p className="text-mute">{t('absenceAssign.note')}</p>
    </div>
  );
}
