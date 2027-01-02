import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useSetHandoverEngineer } from '@/api/sites';
import type { SiteDetail } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * The handover engineer of the site (contract 0.15.9613, migration 9613, dismantle plan 2d): HOTO is owned by the TE Team
 * Lead, who delegates it per site. The current engineer (or "the TE lead keeps HOTO"), a search to pick another user,
 * and Clear; every change goes through the reason dialog (audited). The server enforces who may set it.
 */
export function SiteHandoverEngineer({ site }: { site: SiteDetail }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetHandoverEngineer(site.id);
  const [q, setQ] = useState('');
  const [pick, setPick] = useState<{ id: string; label: string } | null | undefined>(undefined);
  const picker = usePicker(q);
  const cur = site.handover_engineer_id ?? null;
  const save = (reason: string) => set.mutate({ user_id: pick === undefined || pick === null ? null : pick.id, reason }, { onSuccess: () => { toast(t('settings.audited')); setPick(undefined); setQ(''); } });
  const curLabel = picker.data?.find((x) => x.id === cur)?.display_name ?? cur;
  return (
    <section className="mt-3 rounded-md border border-line p-3 text-sm" aria-label={t('hotoEng.title')} data-testid="site-handover-engineer">
      <h3 className="mb-1 font-semibold">{t('hotoEng.title')}</h3>
      <p className="mb-2 text-xs text-mute">{t('hotoEng.note')}</p>
      <p data-testid="hoto-eng-current">{cur ? t('hotoEng.current', { name: curLabel }) : t('hotoEng.none')}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input className="input w-56" data-testid="hoto-eng-search" placeholder={t('hotoEng.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        {cur && <button type="button" className="btn" data-testid="hoto-eng-clear" onClick={() => setPick(null)}>{t('hotoEng.clear')}</button>}
      </div>
      {q.trim().length >= 2 && (
        <ul className="mt-1 space-y-1" data-testid="hoto-eng-results">
          {(picker.data ?? []).slice(0, 8).map((u) => (
            <li key={u.id}><button type="button" className="btn w-full justify-start" data-testid={`hoto-eng-pick-${u.id}`} onClick={() => setPick({ id: u.id, label: u.display_name })}>{u.display_name}</button></li>
          ))}
          {picker.data && picker.data.length === 0 && <li className="text-mute" data-testid="hoto-eng-empty">{t('hotoEng.empty')}</li>}
        </ul>
      )}
      {pick !== undefined && (
        <FormDialog open onClose={() => setPick(undefined)} testid="hoto-eng-dialog" title={t('hotoEng.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} onSubmit={save}>
          <p className="text-sm text-mute" data-testid="hoto-eng-confirm">{pick === null ? t('hotoEng.confirm_clear') : t('hotoEng.confirm_set', { name: pick.label })}</p>
        </FormDialog>
      )}
    </section>
  );
}
