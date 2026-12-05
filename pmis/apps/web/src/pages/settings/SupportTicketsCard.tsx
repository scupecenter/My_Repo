import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGroups } from '@/api/admin';
import { useSetSupportModule, useSupportModule } from '@/api/support';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Support tickets: the switch (off by default) and the group that receives new tickets (none = the System Admins). Audited, with a reason. */
export function SupportTicketsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSupportModule(), set = useSetSupportModule();
  const groups = useGroups();
  const [on, setOn] = useState<boolean | null>(null);
  const [grp, setGrp] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="support-settings-loading" />;
  const cur = q.data;
  const enabled = on ?? cur.enabled;
  const group = grp ?? cur.group_id ?? '';
  const dirty = enabled !== cur.enabled || group !== (cur.group_id ?? '');
  return (
    <section className="card mt-4 space-y-3 p-4" data-testid="page-support-settings">
      <h2 className="font-bold">{t('supportSettings.title')}</h2>
      <p className="text-sm text-mute">{t('supportSettings.note')}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="support-enabled" checked={enabled} disabled={!cur.can_edit} onChange={(e) => setOn(e.target.checked)} />
        {t('supportSettings.enabled')}
      </label>
      <div>
        <label htmlFor="support-group" className="text-sm font-semibold">{t('supportSettings.group')}</label>
        <select id="support-group" className="input mt-1 min-h-11 w-full max-w-sm" data-testid="support-group" value={group} disabled={!cur.can_edit} onChange={(e) => setGrp(e.target.value)}>
          <option value="">{t('supportSettings.group_admins')}</option>
          {(groups.data ?? []).filter((g) => g.is_active !== false).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
        <p className="mt-1 text-xs text-mute">{t('supportSettings.group_hint')}</p>
      </div>
      {cur.can_edit
        ? <button className="btn btn-accent min-h-11" data-testid="support-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
        : <p className="text-sm text-mute" data-testid="support-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="support-settings-dialog" title={t('supportSettings.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled, group_id: group || null, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setOn(null); setGrp(null); } })}>
          <p className="text-sm text-mute">{t('supportSettings.confirm', { state: enabled ? t('supportSettings.on') : t('supportSettings.off') })}</p>
        </FormDialog>
      )}
    </section>
  );
}
