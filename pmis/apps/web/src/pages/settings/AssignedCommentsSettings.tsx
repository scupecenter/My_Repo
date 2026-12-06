import { UserCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAssignedCommentSettings, useSetAssignedCommentSettings } from '@/api/x';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; notify_assignee: boolean; require_due_date: boolean };

/**
 * Settings > Alerts > Assigned comments (FT-38; migration 4286, contract 0.15.4286). On by default. When on, a comment can be given to one person as an action
 * item (due date, open or done). Off refuses new assignments; existing ones read as before. A System Admin changes it with a reason and a step-up (audited).
 */
export function AssignedCommentsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAssignedCommentSettings(), set = useSetAssignedCommentSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="assigned-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, notify_assignee: cur.notify_assignee, require_due_date: cur.require_due_date };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const box = (key: keyof Draft, id: string, label: string, note: string, off: boolean) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={`assigned-${id}`} disabled={ro || off} checked={v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{label}</span><span className="block text-xs text-mute">{note}</span></span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-assigned-comments">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><UserCheck size={16} aria-hidden />{t('assignedc.title')}</h2>
        <p className="text-sm text-mute">{t('assignedc.note')}</p>
      </div>
      {box('enabled', 'enabled', t('assignedc.enabled'), t('assignedc.enabled_note'), false)}
      {box('notify_assignee', 'notify', t('assignedc.notify'), t('assignedc.notify_note'), !v.enabled)}
      {box('require_due_date', 'due', t('assignedc.due'), t('assignedc.due_note'), !v.enabled)}
      <p className="text-xs text-mute" data-testid="assigned-updated">
        {cur.updated_by && cur.updated_at ? t('assignedc.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('assignedc.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="assigned-readonly">{t('assignedc.readonly')}</p>
        : <button className="btn btn-accent" data-testid="assigned-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('assignedc.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="assigned-dialog" title={t('assignedc.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="assigned-confirm">{t('assignedc.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
