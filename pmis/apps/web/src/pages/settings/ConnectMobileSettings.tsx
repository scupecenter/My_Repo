import { Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { downloadUrl, useMobileAppReleases, type MobileAppFile } from '@/api/mobileApp';
import { useConnectMobileFeatures, useSaveConnectMobileFeatures, CONNECT_MOBILE_SEED } from '@/api/connectMobile';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type MobileShape = typeof CONNECT_MOBILE_SEED;

/**
 * Settings > Connect > Mobile (migration 9732, contract 0.15.9732): the Connect Mobile store-prep switch. OFF by default:
 * while off, the Connect manifest is not served and the store wrappers stay inert. A change takes a reason and a step-up
 * and is audited (who, when, old and new value). Read-only without the admin.settings right.
 */
export function ConnectMobileSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectMobileFeatures(), set = useSaveConnectMobileFeatures();
  const [draft, setDraft] = useState<MobileShape | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="cmset-loading" />;
  const cur = q.data;
  const base: MobileShape = { enabled: cur.enabled, install_prompt: cur.install_prompt, android_twa: cur.android_twa, ios_wrapper: cur.ios_wrapper };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = cur.can_edit === false;
  const patch = (p: Partial<MobileShape>) => setDraft({ ...v, ...p });
  const toggle = (key: keyof MobileShape, testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-mobile-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Smartphone size={16} aria-hidden />{t('cmset.title')}</h2>
        <p className="text-sm text-mute">{t('cmset.note')}</p>
      </div>
      {toggle('enabled', 'cmset-enabled', 'cmset.enabled', 'cmset.enabled_note')}
      {toggle('install_prompt', 'cmset-prompt', 'cmset.prompt', 'cmset.prompt_note')}
      {toggle('android_twa', 'cmset-android', 'cmset.android', 'cmset.android_note')}
      {toggle('ios_wrapper', 'cmset-ios', 'cmset.ios', 'cmset.ios_note')}
      <p className="text-xs text-mute" data-testid="cmset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="cmset-readonly">{t('threads.readonly')}</p>
        : <button className="btn btn-accent" data-testid="cmset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}

      <MobileReleaseCards />
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('cmset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cmset-dialog" title={t('cmset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="cmset-confirm">{t('cmset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** The two Connect Mobile package files (Android APK/AAB, iOS IPA) as App
 * Marketplace releases with their download links, in the same screen as the
 * settings above. A release is recorded by a System Admin; until then the
 * file shows as not published yet. iOS installs from the App Store. */
function MobileReleaseCards() {
  const { t } = useTranslation();
  const releases = useMobileAppReleases();
  const card = (file: MobileAppFile) => {
    const release = file === 'android' ? releases.android : releases.ios;
    const url = downloadUrl(release);
    return (
      <div className="card p-4" data-testid={`mobile-app-${file}`}>
        <h3 className="font-bold">{t(file === 'android' ? 'settings.mobile_app_android' : 'settings.mobile_app_ios')}</h3>
        {release ? (
          <>
            <p className="mt-1 text-sm">{t('settings.mobile_app_version')}: {release.version}</p>
            <p className="mt-1 text-sm">{t('settings.mobile_app_status')}: {release.status}</p>
            {url ? (
              <a className="btn btn-accent mt-3 inline-block" href={url} target="_blank" rel="noreferrer">
                {file === 'ios' ? t('settings.mobile_app_appstore') : t('settings.mobile_app_download')}
              </a>
            ) : (
              <p className="mt-3 text-sm text-mute">{t('settings.mobile_app_not_published')}</p>
            )}
          </>
        ) : (
          <p className="mt-1 text-sm text-mute">{t('settings.mobile_app_not_published')}</p>
        )}
      </div>
    );
  };
  return (
    <div className="space-y-2">
      <h3 className="font-bold">{t('settings.mobile_app_title')}</h3>
      <p className="text-sm text-mute">{t('settings.mobile_app_intro')}</p>
      <p className="text-sm text-mute">{t('settings.mobile_app_note')}</p>
      <div className="grid gap-3 md:grid-cols-2">{card('android')}{card('ios')}</div>
      <p className="text-sm">
        <NavLink to="/admin/settings/screens/marketplace-approvals" className="hover:underline">
          {t('settings.mobile_app_open_marketplace')}
        </NavLink>
      </p>
    </div>
  );
}
