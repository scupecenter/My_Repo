import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InfoBanner } from '@/components/InfoBanner';
import { SaveBar, type PendingChange } from '@/components/SaveBar';
import { useToast } from '@/components/Toast';
import { useDirtyKey, useGuardApi } from '@/lib/unsavedGuard';

/**
 * The sticky save bar and the page banner of every Settings page (Settings redesign). It does not own any page's data: each page already tells the
 * unsaved-changes guard that it is dirty and how to save (with the reason rule), and this bar lists those pages, collects the reason once and runs
 * their own save. One summary toast ("N settings saved") after the saves, an error toast when one fails. Discard puts the page back as loaded (the
 * page is opened again). The Security tab is never given this bar: it keeps its own controls.
 */
export function SettingsSaveBar({ onDiscard }: { onDiscard: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const api = useGuardApi();
  useDirtyKey();
  const [busy, setBusy] = useState(false);
  const list = api.dirtyList('settings');
  if (list.length === 0) return null;
  const changes: PendingChange[] = list.flatMap((s, i) => (s.changes?.length ? s.changes : [{ id: `s${i}`, label: s.label ?? t('settings.this_page') }]));
  const needsReason = list.some((s) => s.needsReason);
  const save = async (reason: string) => {
    setBusy(true);
    try {
      let saved = 0;
      for (const s of list) {
        if (!s.onSave) continue;
        const r = await s.onSave(reason);
        if (r === false) { toast(t('unsaved.save_failed'), 'err'); return; }
        saved += s.changes?.length || 1;
      }
      if (saved > 0) toast(t('sui.n_saved', { count: saved }), 'ok');
    } catch { toast(t('unsaved.save_failed'), 'err'); } finally { setBusy(false); }
  };
  return (
    <>
      <InfoBanner tone="notice" testid="settings-unsaved-banner">{needsReason ? t('settings.banner_unsaved_admin') : t('settings.banner_unsaved')}</InfoBanner>
      <SaveBar changes={changes} needsReason={needsReason} busy={busy} onSave={(r) => void save(r)} onDiscard={onDiscard} testid="settings-save-bar" />
    </>
  );
}
