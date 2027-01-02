import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOmTeamAssigned, useSetOmTeamAssigned } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings > Screens > O&M team (contract 0.15.9613, migration 9613, dismantle plan 2c): the project-wide switch
 * views.om_team_assigned. While off, TE FAC (D18) shows in the TE view; once the O&M team is assigned, it shows in the
 * O&M view instead. A System Admin or a delegate of settings edit switches it with a reason (audited).
 */
export function OmTeamAssignedSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useOmTeamAssigned(), set = useSetOmTeamAssigned();
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="omset-loading" />;
  const cur = q.data;
  const save = (reason: string) => set.mutate({ version: cur.version, assigned: !cur.assigned, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } });
  return (
    <section className="card space-y-4 p-4" data-testid="page-om-team-settings">
      <div>
        <h2 className="font-bold">{t('omset.title')}</h2>
        <p className="text-sm text-mute">{t('omset.note')}</p>
      </div>
      <p className="text-sm" data-testid="omset-state">{cur.assigned ? t('omset.on') : t('omset.off')}</p>
      <button className="btn btn-accent" data-testid="omset-toggle" onClick={() => setOpen(true)}>{cur.assigned ? t('omset.turn_off') : t('omset.turn_on')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="omset-dialog" title={t('omset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null} onSubmit={save}>
          <p className="text-sm text-mute" data-testid="omset-confirm">{cur.assigned ? t('omset.confirm_off') : t('omset.confirm_on')}</p>
        </FormDialog>
      )}
    </section>
  );
}
