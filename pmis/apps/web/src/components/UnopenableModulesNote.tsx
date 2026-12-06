import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useProfiles, useReplaceProfile, useUnopenableModules, type UnopenableModule } from '@/api/admin';
import { profileWithView } from '@/components/AccessRequestsPanel';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * N-045: a neutral note on the roles and profiles pages when a module has no profile with View. N-045G: when the note suggests a profile, one click adds
 * View on that module to it, through the same profile PUT as the profile editor (step-up, reason, audit). Nothing else changes; the profile is shared, so
 * everyone who holds it gets the View, and the dialog says so.
 */
export function UnopenableModulesNote() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useUnopenableModules();
  const profiles = useProfiles();
  const replace = useReplaceProfile();
  const [dlg, setDlg] = useState<UnopenableModule | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const items = q.data ?? [];
  if (items.length === 0) return null;
  const target = dlg?.suggested_profile ? profiles.data?.find((p) => p.id === dlg.suggested_profile!.id && p.is_active) : undefined;
  const submit = (reason: string) => {
    if (!dlg || !target) return;
    replace.mutate({ profile: target, body: profileWithView(target, dlg.module_key, reason) }, { onSuccess: () => { toast(t('unopenable.granted')); setDlg(null); }, onError: (e) => setErr(errText(e, t)) });
  };
  return (
    <aside role="status" className="chip mb-4 block bg-openBg text-openInk" data-testid="unopenable-modules" data-count={items.length}>
      <p className="font-semibold">{t('unopenable.title', { n: items.length })}</p>
      <ul className="list-disc ps-5">{items.map((m) => (
        <li key={m.module_key} data-testid={`unopenable-${m.module_key}`}>
          {m.name_en}
          {m.suggested_profile && <> : {t('unopenable.suggest', { name: m.suggested_profile.name_en })} <Link className="underline" to="/admin/profiles">{t('unopenable.open')}</Link>{' '}
            <button type="button" className="btn" data-testid={`unopenable-grant-${m.module_key}`} onClick={() => { setDlg(m); setErr(null); }}>{t('unopenable.grant')}</button></>}
        </li>
      ))}</ul>
      {dlg?.suggested_profile && (
        <FormDialog open onClose={() => setDlg(null)} testid="unopenable-grant-dialog" title={t('unopenable.grant_title', { module: dlg.name_en })}
          disabled={!target} busy={replace.isPending} error={err} onSubmit={submit}>
          <p className="text-sm" data-testid="unopenable-grant-note">{t('unopenable.grant_note', { module: dlg.name_en, profile: dlg.suggested_profile.name_en })}</p>
        </FormDialog>
      )}
    </aside>
  );
}
