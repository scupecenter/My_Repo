import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCompanyStatusPolicy, useSetCompanyStatusPolicy } from '@/api/companyStatusPolicy';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings, Registers, Contractors: what a Suspended or Blacklisted company does on new purchase requests and orders (Q294): block (default) or warn only. */
export function CompanyStatusPolicy() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCompanyStatusPolicy(), set = useSetCompanyStatusPolicy();
  const [pick, setPick] = useState<'warn' | 'block' | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-company-status-policy"><QueryFallback queries={[q]} testid="csp-loading" /></section>;
  const v = pick ?? q.data.status_block;
  const ro = !q.data.can_edit;
  return (
    <section className="card space-y-3 p-4" data-testid="page-company-status-policy">
      <h2 className="font-bold">{t('companyStatusPolicy.title')}</h2>
      <p className="text-sm text-mute">{t('companyStatusPolicy.note')}</p>
      <label className="block max-w-md text-sm font-semibold">{t('companyStatusPolicy.label')}
        <select disabled={ro} className="input mt-1 font-normal" data-testid="csp-mode" value={v} onChange={(e) => setPick(e.target.value as 'warn' | 'block')}>
          <option value="block">{t('companyStatusPolicy.block')}</option>
          <option value="warn">{t('companyStatusPolicy.warn')}</option>
        </select></label>
      {!ro && <button className="btn btn-accent" data-testid="csp-save" disabled={pick === null || pick === q.data.status_block} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && pick && (
        <FormDialog open onClose={() => setOpen(false)} testid="csp-dialog" title={t('companyStatusPolicy.title')} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: q.data.version, body: { status_block: pick, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setPick(null); } })} />
      )}
    </section>
  );
}
