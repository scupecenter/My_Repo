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
export function SettingsSaveBar({ onDiscard, getRecorded }: { onDiscard: () => void; getRecorded?: () => PendingChange[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const api = useGuardApi();
  useDirtyKey();
  const [busy, setBusy] = useState(false);
  const list = api.dirtyList('settings');
  if (list.length === 0) return null;
  // Must-have 6: a dirty page with no onSave cannot be saved from this bar (it saves through its own
  // dialog or button). Say so, naming the page, instead of skipping it silently.
  const unsavable = list.filter((s) => !s.onSave);
  // a page that supplies its own list wins; else what was changed in the page's controls (old and new value); else the page by name (rows added, removed or moved)
  const recorded = getRecorded?.() ?? [];
  const own = list.flatMap((s) => s.changes ?? []);
  const changes: PendingChange[] = own.length ? own : recorded.length ? recorded : list.map((s, i) => ({ id: `s${i}`, label: s.label ?? t('settings.this_page') }));
  const needsReason = list.some((s) => s.needsReason);
  const save = async (reason: string) => {
    setBusy(true);
    try {
      let saved = 0;
      for (const s of list) {
        if (!s.onSave) continue;
        const r = await s.onSave(reason);
        if (r === false) { toast(t('unsaved.save_failed'), 'err'); return; }
        saved += 1;
      }
      const n = Math.max(saved, changes.length);
      if (n > 0) toast(t('sui.n_saved', { count: n }), 'ok');
    } catch { toast(t('unsaved.save_failed'), 'err'); } finally { setBusy(false); }
  };
  return (
    <>
      {unsavable.length > 0 && (
        <InfoBanner tone="notice" testid="settings-unsavable-banner">
          {t('settings.unsavable', { pages: unsavable.map((s) => s.label ?? t('settings.this_page')).join(', ') })}
        </InfoBanner>
      )}
      <SaveBar changes={changes} needsReason={needsReason} busy={busy} onSave={(r) => void save(r)} onDiscard={onDiscard} testid="settings-save-bar" />
    </>
  );
}

/** The yellow note at the top of the page while something is not saved. For a system setting it also says the change applies to everyone and needs a reason. */
export function SettingsUnsavedBanner() {
  const { t } = useTranslation();
  const api = useGuardApi();
  useDirtyKey();
  const list = api.dirtyList('settings');
  if (list.length === 0) return null;
  return <InfoBanner tone="notice" testid="settings-unsaved-banner">{list.some((s) => s.needsReason) ? t('settings.banner_unsaved_admin') : t('settings.banner_unsaved')}</InfoBanner>;
}
