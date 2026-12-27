import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import {
  mobileScheduleSummary,
  type MobileScheduleRun, type MobileScheduleSummary,
} from '../../../connectmobile/src/schedule';

/**
 * Connect Mobile schedule-sync surface, rendered by the Capacitor app
 * (this web app packaged for iOS/Android) inside the schedule integration
 * section: provider, counts and run states only, shaped by the mobile
 * surface from the same links read model; never a token or file payload.
 */
function LastRun({ run, ar }: { run: MobileScheduleRun; ar: boolean }) {
  return (
    <p className="text-xs text-mute" data-testid="schedule-mobile-last-run">
      {ar ? 'آخر تشغيل' : 'Last run'}: <span dir="ltr">{run.provider}</span>
      {' · '}<span dir="ltr">{run.projectKey}</span>
      {' · '}<span dir="ltr">{run.direction}</span>
      {' · '}<span dir="ltr">{run.status}</span>
      {run.receivedAt && <> {' · '}<span dir="ltr">{run.receivedAt}</span></>}
    </p>
  );
}

export function ScheduleMobilePanel() {
  const { i18n } = useTranslation();
  const ar = i18n.language?.startsWith('ar') === true;
  const q = useQuery<MobileScheduleSummary>({
    queryKey: ['schedule-mobile-summary'],
    queryFn: async () => mobileScheduleSummary(
      await api.get<unknown>('/settings/integrations/external/schedule/links')),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const s = q.data;
  return (
    <div className="mt-2 space-y-1 rounded border border-border p-3" data-testid="schedule-mobile-panel">
      <h4 className="text-sm font-semibold">{ar ? 'مزامنة الجدولة على الهاتف' : 'Schedule sync on mobile'}</h4>
      {q.isError && (
        <p role="alert" className="text-sm text-danger">
          {ar ? 'تعذّرت قراءة ملخص الجدولة.' : 'The schedule summary could not be read.'}
        </p>
      )}
      {s && (
        <>
          <p className="text-sm text-mute">
            {ar ? 'الروابط' : 'Links'}: {s.linksTotal}
            {' · '}{ar ? 'التشغيلات' : 'Runs'}: {s.runsTotal}
            {' · '}{ar ? 'الفاشلة' : 'Failed'}: {s.failedRuns}
            {s.nextOffset !== null && <> {' · '}{ar ? 'المزيد متاح' : 'More available'}</>}
          </p>
          {s.lastRun && <LastRun run={s.lastRun} ar={ar} />}
        </>
      )}
    </div>
  );
}
