import { ShieldCheck } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSecurityRoleAccess, useSetSecurityRoleAccess } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useSettingsPageBar } from './SettingsShell';
import { fmtDateTime } from '@/lib/time';

/**
 * Settings, Security, Pages (N-050, migration 0893, contract 0.15.893): the security settings pages open for a System Admin and a
 * settings editor; a role that only views does not see them unless it is allowed here. Empty by default = hidden from every
 * view-only role. Only a System Admin changes the list, with a reason and a step-up, and the change is audited; the database
 * checks the same rule again in app_may_view_security_settings before every security settings page.
 */
export function SecurityPages() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSecurityRoleAccess(), set = useSetSecurityRoleAccess();
  const [draft, setDraft] = useState<string[] | null>(null);
  const [open, setOpen] = useState(false);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own buttons
  const inShell = useSettingsPageBar({ enabled: !!q.data?.can_edit, dirty: !!draft && !!q.data && draft.slice().sort().join(',') !== q.data.roles.filter((r) => r.allowed).map((r) => r.id).sort().join(','), saving: set.isPending, saveTestId: 'secpages-save', onSave: () => setOpen(true), onDiscard: () => setDraft(null) });
  if (!q.data) return <QueryFallback queries={[q]} testid="secpages-loading" />;
  const cur = q.data;
  const allowedOf = (ids: string[]) => new Set(ids);
  const curIds = cur.roles.filter((r) => r.allowed).map((r) => r.id).sort();
  const v = (draft ?? curIds).slice().sort();
  const dirty = v.join(',') !== curIds.join(',');
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const toggle = (id: string, on: boolean) => {
    const s = allowedOf(v);
    if (on) s.add(id); else s.delete(id);
    setDraft([...s]);
  };
  const save = (reason: string, done?: (ok: boolean) => void) =>
    set.mutate({ version: cur.version, allowed_role_ids: v, reason }, {
      onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); },
      onError: () => done?.(false),
    });
  return (
    <section className="card space-y-4 p-4" data-testid="page-security-pages">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldCheck size={16} aria-hidden />{t('secpages.title')}</h2>
        <p className="text-sm text-mute">{t('secpages.note')}</p>
      </div>
      <div className="space-y-2">
        {cur.roles.map((r) => (
          <label key={r.id} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`secpages-role-${r.code}`} checked={v.includes(r.id)} disabled={ro} onChange={(e) => toggle(r.id, e.target.checked)} />
            <span className="font-semibold">{ar && r.name_ar ? r.name_ar : r.name_en}</span>
            <span className="text-xs text-mute">{r.code}</span>
          </label>
        ))}
        {cur.roles.length === 0 && <p className="text-sm text-mute" data-testid="secpages-empty">{t('secpages.empty')}</p>}
      </div>
      <p className="text-xs text-mute" data-testid="secpages-updated">
        {cur.updated_by && cur.updated_at ? t('seclocks.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('secpages.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="secpages-readonly">{t('seclocks.readonly')}</p>
        : inShell ? null : <button className="btn btn-accent" data-testid="secpages-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="secpages-dialog" title={t('secpages.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="secpages-confirm">
            {t('secpages.confirm', { count: v.length })}
          </p>
        </FormDialog>
      )}
    </section>
  );
}
