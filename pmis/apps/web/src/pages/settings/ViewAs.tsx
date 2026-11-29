import { Eye } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useSession } from '@/api/hooks';
import { useEndViewAs, useStartViewAs } from '@/api/settings';
import type { UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Security > View as (N-092, view-as part; migration 0905, contract 0.15.905). A System Admin views the workspace
 * exactly as another user sees it: every read runs with that user's rights, and the session writes nothing until the view-as
 * ends. Start asks a reason and the password (step-up); start and end are audited.
 */
export function ViewAsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const session = useSession();
  const start = useStartViewAs(), end = useEndViewAs();
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<UserPickerItem | null>(null);
  const [openStart, setOpenStart] = useState(false);
  const [openEnd, setOpenEnd] = useState(false);
  const picker = usePicker(q);
  const viewAs = session.data?.authenticated ? session.data.view_as : null;
  const dirty = pick !== null;
  const ar = i18n.language === 'ar';
  const doStart = (reason: string, done?: (ok: boolean) => void) => {
    if (!pick) return;
    start.mutate({ user_id: pick.id, reason },
      { onSuccess: () => { toast(t('viewas.started', { name: pick.display_name })); setOpenStart(false); setPick(null); setQ(''); done?.(true); }, onError: () => done?.(false) });
  };
  const doEnd = () => {
    end.mutate(undefined, { onSuccess: () => { toast(t('viewas.ended')); setOpenEnd(false); } });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-view-as">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Eye size={16} aria-hidden />{t('viewas.title')}</h2>
        <p className="text-sm text-mute">{t('viewas.note')}</p>
      </div>
      {viewAs?.user ? (
        <div className="space-y-3">
          <p className="text-sm" data-testid="viewas-current">{t('viewas.current', { name: viewAs.user.display_name, when: fmtDateTime(viewAs.started_at, ar ? 'ar' : 'en') })}</p>
          <button className="btn btn-accent" data-testid="viewas-end" onClick={() => setOpenEnd(true)}>{t('viewas.end')}</button>
        </div>
      ) : (
        <div className="space-y-3">
          <div>
            <label className="block text-sm font-semibold" htmlFor="va-q">{t('viewas.search_label')}</label>
            <input id="va-q" className="input mt-1 w-full" data-testid="viewas-search" value={q} onChange={(e) => { setQ(e.target.value); setPick(null); }} placeholder={t('viewas.search_placeholder')} />
          </div>
          {picker.data && picker.data.length > 0 && !pick && (
            <ul className="divide-y divide-line rounded-md border border-line" data-testid="viewas-results">
              {picker.data.map((p) => (
                <li key={p.id}><button type="button" className="block w-full px-3 py-2 text-start text-sm hover:bg-accentSoft" data-testid={`viewas-pick-${p.id}`} onClick={() => setPick(p)}>{p.display_name}{p.employee_id ? ` · ${p.employee_id}` : ''}</button></li>
              ))}
            </ul>
          )}
          {pick && <p className="text-sm" data-testid="viewas-picked">{t('viewas.picked', { name: pick.display_name })}</p>}
          <button className="btn btn-accent" data-testid="viewas-start" disabled={!pick} onClick={() => setOpenStart(true)}>{t('viewas.start')}</button>
        </div>
      )}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('viewas.title')} onSave={(reason) => new Promise<boolean>((res) => doStart(reason, res))} />
      {openStart && pick && (
        <FormDialog open onClose={() => setOpenStart(false)} testid="viewas-start-dialog" title={t('viewas.start')} busy={start.isPending} error={start.isError ? errText(start.error, t) : null}
          onSubmit={(reason) => doStart(reason)}>
          <p className="text-sm text-mute" data-testid="viewas-confirm-start">{t('viewas.confirm_start', { name: pick.display_name })}</p>
        </FormDialog>
      )}
      {openEnd && (
        <FormDialog open onClose={() => setOpenEnd(false)} testid="viewas-end-dialog" title={t('viewas.end')} busy={end.isPending} error={end.isError ? errText(end.error, t) : null} withReason={false}
          onSubmit={() => doEnd()}>
          <p className="text-sm text-mute" data-testid="viewas-confirm-end">{t('viewas.confirm_end')}</p>
        </FormDialog>
      )}
    </section>
  );
}
